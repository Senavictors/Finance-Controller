/** Inbox de revisão sobre o ledger em memória. Dados sintéticos. */
import { describe, expect, it, vi } from 'vitest'

import { USER, OTHER_USER, day, makeLedgerEnv } from '@/server/modules/ledger/testing'
import { createInMemoryRuleRepository, createRulesService } from '@/server/modules/rules'

import { createReviewService } from './review-service'

const categories = [
  { id: 'c-food', name: 'sintetico-mercado', type: 'EXPENSE' as const, isArchived: false },
  { id: 'c-pay', name: 'sintetico-salario', type: 'INCOME' as const, isArchived: false },
]

async function setup(today = () => '2026-10-05') {
  const env = makeLedgerEnv()
  const rules = createRulesService({
    rules: createInMemoryRuleRepository(),
    categories: { listByUser: async () => categories },
    transactions: { list: async () => [], apply: async () => {} },
    merchants: { resolve: async () => null },
    clock: () => new Date('2026-10-05T12:00:00.000Z'),
  })
  const service = createReviewService({
    ledger: env.svc,
    categories: { listByUser: async () => categories },
    accounts: { list: async () => [{ id: 'acc-a', name: 'sintetico-conta' }] },
    rules,
    merchants: { memory: async () => ({ merchants: [], recent: [] }), refresh: async () => {} },
    transferCandidates: async () => new Set(),
    today,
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
  return { env, service, rules, add }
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

  it('Pix genérico vira regra pela contraparte, não por "transferencia enviada"', async () => {
    const { service, add, rules } = await setup()
    const pix = await add('Transferência enviada pelo Pix - PESSOA SINTETICA - BANCO FICTICIO')
    const result = await service.resolveReviewItem(USER, {
      id: pix.id,
      categoryId: 'c-food',
      alwaysForMerchant: true,
    })
    expect(result).toMatchObject({
      rule: 'CREATED',
      ruleCondition: 'descrição contém "PESSOA SINTETICA"',
    })
    expect((await rules.listRules(USER))[0]!.conditions).toEqual({
      field: 'rawDescription',
      op: 'contains',
      value: 'PESSOA SINTETICA',
    })
    await add('Transferência enviada pelo Pix - OUTRA CONTRAPARTE - BANCO FICTICIO')
    expect((await service.listReviewQueue(USER)).items[0]!.suggestions).toEqual([])
  })

  it('sem parte específica não cria regra e avisa', async () => {
    const { service, add, rules, env } = await setup()
    const pix = await add('Transferência enviada pelo Pix')
    const result = await service.resolveReviewItem(USER, {
      id: pix.id,
      categoryId: 'c-food',
      alwaysForMerchant: true,
    })
    expect(result.rule).toBeNull()
    expect(result.warning).toContain('genérica demais')
    expect(await rules.listRules(USER)).toEqual([])
    expect(env.repo.txns.get(pix.id)!.categoryId).toBe('c-food')
  })

  it('falha ao salvar a regra mantém o item na fila', async () => {
    const { service, add, rules, env } = await setup()
    const txn = await add('sintetico feira')
    vi.spyOn(rules, 'createRule').mockRejectedValueOnce(new Error('sintetico-falha'))
    await expect(
      service.resolveReviewItem(USER, {
        id: txn.id,
        categoryId: 'c-food',
        alwaysForMerchant: true,
      }),
    ).rejects.toThrow('sintetico-falha')
    expect(env.repo.txns.get(txn.id)).toMatchObject({ review: 'NEEDS_REVIEW', categoryId: null })
  })

  it('ajuste de conferência de saldo fica fora da fila', async () => {
    const { service, add } = await setup()
    await add('Ajuste de conciliação', {
      kind: 'ADJUSTMENT',
      amount: -100,
      occurrenceKey: 'reconciliation:acc-a:2026-10-01',
    })
    expect(await service.pendingCount(USER)).toBe(0)
    expect((await service.listReviewQueue(USER)).items).toEqual([])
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

  it('adiar grava a data e tira o item da fila até lá', async () => {
    let today = '2026-10-05'
    const { service, add, env } = await setup(() => today)
    const txn = await add('sintetico adiar')
    await expect(
      service.snoozeReviewItem(USER, { id: txn.id, until: '2026-10-05' }),
    ).rejects.toThrow('futura')
    expect(await service.snoozeReviewItem(USER, { id: txn.id })).toMatchObject({
      until: '2026-10-06',
    })
    expect(await service.listReviewQueue(USER)).toEqual({ items: [], snoozed: 1 })
    expect(await service.pendingCount(USER)).toBe(0)
    expect((await env.svc.listReviewSnoozes(env.ctx)).get(txn.id)).toEqual(day('2026-10-06'))
    expect(env.repo.txns.get(txn.id)!.review).toBe('NEEDS_REVIEW')

    today = '2026-10-06'
    expect(await service.pendingCount(USER)).toBe(1)
    await service.resolveReviewItem(USER, { id: txn.id, categoryId: 'c-food' })
    expect(await env.svc.listReviewSnoozes(env.ctx)).toEqual(new Map())
    expect(await service.listReviewQueue(USER)).toEqual({ items: [], snoozed: 0 })
  })

  it('lote revisa vários e a fila consulta só pendentes e dias vizinhos', async () => {
    const { service, add, env } = await setup()
    const a = await add('sintetico um', { categoryId: 'c-food' })
    const b = await add('sintetico dois', { categoryId: 'c-food', amount: 200 })
    await add('sintetico antigo', { date: day('2020-01-01'), review: 'REVIEWED' })
    const list = vi.spyOn(env.repo, 'listTransactions')
    const result = await service.markReviewed(USER, { ids: [a.id, b.id] })
    expect(result.reviewed).toEqual([a.id, b.id])
    expect(await service.pendingCount(USER)).toBe(0)
    for (const [, filter] of list.mock.calls) {
      expect(filter.review === 'NEEDS_REVIEW' || filter.dates !== undefined).toBe(true)
    }
  })
})

describe('"sempre usar": guarda de amplitude', () => {
  async function always(service: Awaited<ReturnType<typeof setup>>['service'], id: string) {
    return service.resolveReviewItem(USER, { id, categoryId: 'c-food', alwaysForMerchant: true })
  }

  it('não cria regra que pegaria muitas descrições diferentes', async () => {
    const { service, add, rules, env } = await setup()
    for (const name of ['ALFA', 'BETA', 'GAMA', 'DELTA']) {
      await add(`sintetico-operacao-xyz EMPRESA ${name}`, { review: 'REVIEWED' })
    }
    const txn = await add('sintetico-operacao-xyz PESSOA SINTETICA')

    const result = await always(service, txn.id)

    expect(result).toMatchObject({ reviewed: true, rule: null, ruleCondition: null })
    expect(result.warning).toContain('4 lançamentos de 4 descrições diferentes')
    expect(result.warning).toContain('"sintetico-operacao-xyz EMPRESA ')
    expect(await rules.listRules(USER)).toEqual([])
    expect(env.repo.txns.get(txn.id)).toMatchObject({ categoryId: 'c-food', review: 'REVIEWED' })
  })

  it('cria a regra do estabelecimento recorrente', async () => {
    const { service, add } = await setup()
    for (let i = 0; i < 9; i++) await add('PADARIA SINTETICA', { review: 'REVIEWED' })
    const txn = await add('PADARIA SINTETICA')

    expect(await always(service, txn.id)).toMatchObject({ rule: 'CREATED', warning: null })
  })

  it('ignora o que tem mais de 12 meses', async () => {
    const { service, add } = await setup()
    for (const name of ['ALFA', 'BETA', 'GAMA']) {
      await add(`sintetico-operacao-xyz EMPRESA ${name}`, {
        review: 'REVIEWED',
        date: day('2025-01-01'),
      })
    }
    const txn = await add('sintetico-operacao-xyz PESSOA SINTETICA')

    expect(await always(service, txn.id)).toMatchObject({ rule: 'CREATED' })
  })
})
