/** Inbox de revisão sobre o ledger em memória. Dados sintéticos. */
import { describe, expect, it, vi } from 'vitest'

import type { LedgerUnitOfWork } from '@/server/modules/ledger'
import { USER, OTHER_USER, day, makeLedgerEnv } from '@/server/modules/ledger/testing'
import { createInMemoryRuleRepository, createRulesService } from '@/server/modules/rules'

import type { ReviewStatePatch } from './ports'
import { createReviewService } from './review-service'

const categories = [
  { id: 'c-food', name: 'sintetico-mercado', type: 'EXPENSE' as const, isArchived: false },
  { id: 'c-pay', name: 'sintetico-salario', type: 'INCOME' as const, isArchived: false },
]

async function setup({ writable = true } = {}) {
  const env = makeLedgerEnv()
  const snoozed = new Map<string, Date>()
  const rules = createRulesService({
    rules: createInMemoryRuleRepository(),
    categories: { listByUser: async () => categories },
    transactions: { list: async () => [], apply: async () => {} },
    merchants: { resolve: async () => null },
    clock: () => new Date('2026-10-05T12:00:00.000Z'),
  })
  const write = vi.fn(async (_uow: LedgerUnitOfWork, id: string, patch: ReviewStatePatch) => {
    if (patch.snoozedUntil) snoozed.set(id, patch.snoozedUntil)
    // O ledger em memória não expõe a escrita: o teste altera a linha como ele faria.
    if (patch.review) env.repo.txns.get(id)!.review = patch.review
  })
  const service = createReviewService({
    ledger: env.svc,
    state: { snoozes: async () => snoozed, canWrite: () => writable, write },
    categories: { listByUser: async () => categories },
    accounts: { list: async () => [{ id: 'acc-a', name: 'sintetico-conta' }] },
    rules,
    merchants: { memory: async () => ({ merchants: [], recent: [] }), refresh: async () => {} },
    transferCandidates: async () => new Set(),
    today: () => '2026-10-05',
  })
  const add = async (description: string, patch: Record<string, unknown> = {}) =>
    (
      await env.svc.createTransaction(env.ctx, {
        accountId: 'acc-a',
        kind: 'EXPENSE',
        amount: 1500,
        date: day('2026-10-01'),
        description,
        review: 'NEEDS_REVIEW',
        ...patch,
      })
    ).transaction
  return { env, service, rules, add, write }
}

describe('fila de revisão', () => {
  it('lista motivos, ordena match primeiro e marca duplicados', async () => {
    const { service, add } = await setup()
    await add('sintetico padaria', { date: day('2026-10-03') })
    await add('sintetico padaria', { date: day('2026-10-03') })
    await add('sintetico internet', { amount: 9900, date: day('2026-10-01') })
    await add('sintetico internet', {
      amount: 9900,
      date: day('2026-10-02'),
      status: 'PLANNED',
      review: 'REVIEWED',
    })

    const { items } = await service.listReviewQueue(USER)
    expect(items).toHaveLength(3)
    expect(items[0]!.reasons).toContain('MATCH_AMBIGUO')
    expect(items[1]!.reasons).toEqual(['SEM_CATEGORIA', 'POSSIVEL_DUPLICADO'])
    expect((await service.reviewSummary(USER)).byReason.POSSIVEL_DUPLICADO).toBe(2)
    expect((await service.listReviewQueue(OTHER_USER)).items).toEqual([])
  })

  it('resolve com categoria do dono, cria a regra e passa a sugeri-la', async () => {
    const { service, add, env } = await setup()
    const first = await add('sintetico feira')
    const result = await service.resolveReviewItem(USER, {
      id: first.id,
      categoryId: 'c-food',
      alwaysForMerchant: true,
    })
    expect(result).toMatchObject({ reviewed: true, rule: 'CREATED' })
    expect(env.repo.txns.get(first.id)).toMatchObject({
      categoryId: 'c-food',
      categorySource: 'USER',
      review: 'REVIEWED',
      userLocked: { categoryId: true },
    })

    const second = await add('sintetico feira', { date: day('2026-09-01') })
    const { items } = await service.listReviewQueue(USER)
    expect(items[0]!.suggestions[0]).toMatchObject({ categoryId: 'c-food', source: 'RULE_USER' })
    await service.resolveReviewItem(USER, { id: second.id, acceptSuggestion: true })
    expect(env.repo.txns.get(second.id)!.categorySource).toBe('RULE')
  })

  it('recusa sem categoria, de outro tipo ou de outro usuário', async () => {
    const { service, add } = await setup()
    const txn = await add('sintetico loja')
    await expect(service.resolveReviewItem(USER, { id: txn.id })).rejects.toThrow('categoria')
    await expect(
      service.resolveReviewItem(USER, { id: txn.id, categoryId: 'c-pay' }),
    ).rejects.toThrow('outro tipo')
    await expect(
      service.resolveReviewItem(OTHER_USER, { id: txn.id, categoryId: 'c-food' }),
    ).rejects.toThrow('não está na fila')
  })

  it('lote pula duplicados e sem categoria', async () => {
    const { service, add } = await setup()
    const ok = await add('sintetico ok', { categoryId: 'c-food' })
    const bare = await add('sintetico sem', { amount: 100 })
    const result = await service.markReviewed(USER, { ids: [ok.id, bare.id] })
    expect(result.reviewed).toEqual([ok.id])
    expect(result.skipped).toEqual([{ id: bare.id, reason: 'Sem categoria.' }])
  })

  it('adiar tira da fila sem mudar a revisão', async () => {
    const { service, add, env } = await setup()
    const txn = await add('sintetico adiar')
    await expect(
      service.snoozeReviewItem(USER, { id: txn.id, until: '2026-10-05' }),
    ).rejects.toThrow('futura')
    expect(await service.snoozeReviewItem(USER, { id: txn.id })).toMatchObject({
      until: '2026-10-06',
    })
    expect(await service.listReviewQueue(USER)).toEqual({ items: [], snoozed: 1 })
    expect(env.repo.txns.get(txn.id)!.review).toBe('NEEDS_REVIEW')
  })

  it('sem a escrita no ledger: grava a categoria, avisa e não adia', async () => {
    const { service, add, env, write } = await setup({ writable: false })
    const txn = await add('sintetico limite')
    const result = await service.resolveReviewItem(USER, { id: txn.id, categoryId: 'c-food' })
    expect(result.reviewed).toBe(false)
    expect(env.repo.txns.get(txn.id)!.categoryId).toBe('c-food')
    await expect(service.snoozeReviewItem(USER, { id: txn.id })).rejects.toThrow('ledger')
    expect(write).not.toHaveBeenCalled()
  })
})
