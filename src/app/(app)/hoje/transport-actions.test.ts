import { beforeEach, describe, expect, it, vi } from 'vitest'

import { TransportError } from '@/server/modules/transport'

const mocks = vi.hoisted(() => ({
  validateSession: vi.fn(),
  revalidatePath: vi.fn(),
  mark: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock('@/server/auth', () => ({ validateSession: mocks.validateSession }))
vi.mock('@/server/modules/transport/infra/default-deps', () => ({
  getTransportDeps: () => ({}),
}))
vi.mock('@/server/modules/transport', async (original) => ({
  ...(await original<typeof import('@/server/modules/transport')>()),
  markTransportPurpose: mocks.mark,
}))

import { markTransportPurposeAction } from './transport-actions'

const input = { items: [{ id: 'sintetico-txn', purpose: 'WORK' }] }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.validateSession.mockResolvedValue({ userId: 'sintetico-usuario' })
  mocks.mark.mockResolvedValue({ changed: [{ id: 'sintetico-txn', previous: null }] })
})

describe('markTransportPurposeAction', () => {
  it('marca pelo caso de uso, devolve os anteriores e revalida a Hoje', async () => {
    expect(await markTransportPurposeAction(input)).toEqual({
      ok: true,
      changed: [{ id: 'sintetico-txn', previous: null }],
    })
    expect(mocks.mark).toHaveBeenCalledWith('sintetico-usuario', input, {})
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/hoje')
  })

  it('sem sessão ou com entrada inválida não grava', async () => {
    expect(await markTransportPurposeAction({ items: [] })).toMatchObject({ ok: false })
    mocks.validateSession.mockResolvedValue(null)
    expect(await markTransportPurposeAction(input)).toEqual({
      ok: false,
      error: 'Sua sessão expirou. Entre de novo.',
    })
    expect(mocks.mark).not.toHaveBeenCalled()
  })

  it('erro de regra chega em português; o inesperado não vaza', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.mark.mockRejectedValue(
      new TransportError('TRANSPORT_NOT_TRANSPORT', 'Este gasto não é de transporte.'),
    )
    expect(await markTransportPurposeAction(input)).toEqual({
      ok: false,
      error: 'Este gasto não é de transporte.',
    })
    mocks.mark.mockRejectedValue(new Error('sintetico-detalhe'))
    expect(await markTransportPurposeAction(input)).toEqual({
      ok: false,
      error: 'Não foi possível concluir. Tente novamente.',
    })
    expect(log).toHaveBeenCalledWith('[transporte] ação falhou', 'Error')
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
    log.mockRestore()
  })
})
