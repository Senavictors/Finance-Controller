import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createDeferredDelete, UNDO_WINDOW_MS, type DeleteOutcome } from './deferred-delete'

function setup(outcome: DeleteOutcome = { ok: true }) {
  const send = vi.fn(async () => outcome)
  const onCommit = vi.fn()
  const onSettled = vi.fn()
  const controller = createDeferredDelete({ send, onCommit, onSettled })
  return { controller, send, onCommit, onSettled }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('createDeferredDelete', () => {
  it('esconde na hora e só envia quando a janela acaba', async () => {
    const { controller, send, onCommit, onSettled } = setup()
    expect(controller.request('a')).toBe(true)
    expect(controller.hidden().has('a')).toBe(true)

    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS - 1)
    expect(send).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(send).toHaveBeenCalledExactlyOnceWith('a')
    expect(onCommit).toHaveBeenCalledWith('a')
    expect(onSettled).toHaveBeenCalledWith('a', { ok: true })
    expect(controller.hidden().has('a')).toBe(true)
    expect(controller.undo('a')).toBe(false)
  })

  it('desfazer reexibe e nunca envia', async () => {
    const { controller, send } = setup()
    controller.request('a')
    expect(controller.undo('a')).toBe(true)
    expect(controller.hidden().size).toBe(0)
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
    expect(send).not.toHaveBeenCalled()
  })

  it('flush envia já o que está pendente, uma vez só', async () => {
    const { controller, send } = setup()
    controller.request('a')
    controller.request('b')
    expect(controller.request('a')).toBe(false)
    controller.flush()
    controller.flush()
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
    expect(send.mock.calls).toEqual([['a'], ['b']])
  })

  it('falha no envio reexibe a linha', async () => {
    const { controller, onSettled } = setup({ ok: false, error: 'x' })
    controller.request('a')
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
    expect(controller.hidden().has('a')).toBe(false)
    expect(onSettled).toHaveBeenCalledWith('a', { ok: false, error: 'x' })
  })

  it('envio que rejeita reexibe a linha e permite excluir de novo', async () => {
    const send = vi.fn(async (): Promise<DeleteOutcome> => {
      throw new Error('rede')
    })
    const onSettled = vi.fn()
    const controller = createDeferredDelete({ send, onSettled })
    controller.request('a')
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
    expect(controller.hidden().size).toBe(0)
    expect(onSettled).toHaveBeenCalledWith('a', expect.objectContaining({ ok: false }))
    expect(controller.request('a')).toBe(true)
  })

  it('duas exclusões seguidas têm janelas próprias; desfazer uma não afeta a outra', async () => {
    const { controller, send } = setup()
    controller.request('a')
    await vi.advanceTimersByTimeAsync(1000)
    controller.request('b')
    controller.undo('a')
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS - 1)
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(send.mock.calls).toEqual([['b']])
    expect([...controller.hidden()]).toEqual(['b'])
  })

  it('avisa quem assina e troca a referência do conjunto', () => {
    const { controller } = setup()
    const listener = vi.fn()
    const unsubscribe = controller.subscribe(listener)
    const before = controller.hidden()
    controller.request('a')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(controller.hidden()).not.toBe(before)
    unsubscribe()
    controller.undo('a')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
