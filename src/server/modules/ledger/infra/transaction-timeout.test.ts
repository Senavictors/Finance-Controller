import { describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '@/generated/prisma/client'
import { PrismaLedgerRepository } from './prisma-ledger-repository'

describe('timeout da transação do ledger', () => {
  function setup() {
    const $transaction = vi.fn().mockResolvedValue('ok')
    const repo = new PrismaLedgerRepository({ $transaction } as unknown as PrismaClient)
    const optionsOf = () => $transaction.mock.calls[0]![1]
    return { repo, optionsOf }
  }

  it('padrão de 15 s', async () => {
    const { repo, optionsOf } = setup()
    await repo.withTransaction(async () => 'ok')
    expect(optionsOf()).toEqual({ maxWait: 5_000, timeout: 15_000 })
  })

  it('timeoutMs vale só para a transação que o pediu', async () => {
    const { repo, optionsOf } = setup()
    await repo.withTransaction(async () => 'ok', { timeoutMs: 120_000 })
    expect(optionsOf()).toEqual({ maxWait: 5_000, timeout: 120_000 })
  })
})
