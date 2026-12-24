import { describe, expect, it, vi } from 'vitest'

import { createInMemoryIdempotencyRepository } from '../infra/in-memory-idempotency-repository'
import { IdempotencyPendingError, createRunOnce } from './run-once'

const USER = 'sintetico-user'
const KEY = 'sintetico-chave-1'

const setup = () => {
  const repository = createInMemoryIdempotencyRepository()
  return { repository, runOnce: createRunOnce(repository) }
}

describe('runOnce', () => {
  it('repetição devolve o resultado gravado sem executar de novo', async () => {
    const { runOnce } = setup()
    const action = vi.fn(async () => 'r1')
    expect(await runOnce(USER, 's', KEY, action)).toEqual({ replayed: false, resultId: 'r1' })
    expect(await runOnce(USER, 's', KEY, action)).toEqual({ replayed: true, resultId: 'r1' })
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('separa a chave por usuário e por scope', async () => {
    const { runOnce } = setup()
    const action = vi.fn(async () => 'r')
    await runOnce(USER, 's', KEY, action)
    await runOnce(USER, 'outro', KEY, action)
    await runOnce('sintetico-outro', 's', KEY, action)
    expect(action).toHaveBeenCalledTimes(3)
  })

  it('falha da ação libera a chave', async () => {
    const { runOnce } = setup()
    await expect(
      runOnce(USER, 's', KEY, async () => {
        throw new Error('sintetico-falha')
      }),
    ).rejects.toThrow('sintetico-falha')
    expect(await runOnce(USER, 's', KEY, async () => 'r2')).toEqual({
      replayed: false,
      resultId: 'r2',
    })
  })

  it('corrida: só uma das chamadas simultâneas executa', async () => {
    const { runOnce } = setup()
    const action = vi.fn(async () => 'r1')
    const results = await Promise.allSettled([
      runOnce(USER, 's', KEY, action),
      runOnce(USER, 's', KEY, action),
    ])
    expect(action).toHaveBeenCalledTimes(1)
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const failed = results.find((r) => r.status === 'rejected')
    expect((failed as PromiseRejectedResult).reason).toBeInstanceOf(IdempotencyPendingError)
  })

  it('corrida perdida depois de a outra terminar devolve o resultado dela', async () => {
    const { repository } = setup()
    let reads = 0
    const runOnce = createRunOnce({
      ...repository,
      find: async () => (reads++ === 0 ? null : { resultId: 'r-outra' }),
      reserve: async () => false,
    })
    const action = vi.fn(async () => 'r1')
    expect(await runOnce(USER, 's', KEY, action)).toEqual({ replayed: true, resultId: 'r-outra' })
    expect(action).not.toHaveBeenCalled()
  })

  it('se registrar o resultado falhar, a chave continua reservada', async () => {
    const { repository } = setup()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const runOnce = createRunOnce({
      ...repository,
      complete: async () => {
        throw new Error('sintetico-banco')
      },
    })
    const action = vi.fn(async () => 'r1')
    expect(await runOnce(USER, 's', KEY, action)).toEqual({ replayed: false, resultId: 'r1' })
    await expect(runOnce(USER, 's', KEY, action)).rejects.toThrow(IdempotencyPendingError)
    expect(action).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})
