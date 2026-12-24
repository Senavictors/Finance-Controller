import { describe, expect, it } from 'vitest'
import { expectCacheMatchesLedger } from '@/server/modules/ledger/testing'
import { addContribution } from './add-contribution'
import { archiveGoal } from './archive-goal'
import { convertWishToPurchase } from './convert-wish-to-purchase'
import { createGoal, type CreateGoalInput } from './create-goal'
import { listGoals } from './list-goals'
import { reorderPriorities } from './reorder-priorities'
import { OTHER_USER, USER, day, makeGoalsEnv } from './test-helpers'
import { updateGoal } from './update-goal'

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    return (error as { code?: string }).code
  }
  return undefined
}

function setup() {
  const env = makeGoalsEnv()
  const create = (input: Partial<CreateGoalInput> = {}, userId = USER) =>
    createGoal(
      userId,
      { kind: 'RESERVE', name: 'Meta fictícia', targetCents: 600_000, ...input },
      env.deps,
    )
  const add = (id: string, amountCents: number, extra = {}) =>
    addContribution(USER, id, { amountCents, ...extra }, env.deps)
  const list = async (options = {}) => (await listGoals(USER, options, env.deps)).goals
  return { ...env, create, add, list }
}

describe('criação e CRUD', () => {
  it('cria os quatro tipos e lista na ordem de exibição', async () => {
    const env = setup()
    const loan = await env.makeLoan()
    await env.create({ kind: 'WISH', name: 'Desejo' })
    await env.create({ kind: 'DEBT_PAYOFF', targetCents: undefined, loanId: loan.id })
    await env.create({ kind: 'PRIORITY', categoryId: 'cat-ok' })
    await env.create({ accountId: 'acc-sav', targetDate: day('2027-04-05'), notes: ' nota ' })
    const goals = await env.list()
    expect(goals.map((g) => g.kind)).toEqual(['RESERVE', 'PRIORITY', 'DEBT_PAYOFF', 'WISH'])
    expect(goals[0]).toMatchObject({
      targetDate: '2027-04-05',
      notes: 'nota',
      progress: { monthlyNeededCents: 100_000, etaDate: null, onTrack: null },
    })
    expect((await env.list({ kind: 'WISH' })).map((g) => g.name)).toEqual(['Desejo'])
  })

  it('valida alvo, dívida, conta e categoria', async () => {
    const env = setup()
    const other = await env.makeLoan(OTHER_USER, 'acc-other')
    const overdraft = 'loan-x'
    const cases: Array<[Partial<CreateGoalInput>, string]> = [
      [{ targetCents: 0 }, 'GOAL_INVALID_INPUT'],
      [{ kind: 'DEBT_PAYOFF', targetCents: undefined }, 'GOAL_INVALID_INPUT'],
      [{ kind: 'DEBT_PAYOFF', loanId: other.id }, 'GOAL_DERIVED_VALUE'],
      [{ kind: 'DEBT_PAYOFF', targetCents: undefined, loanId: other.id }, 'GOAL_LOAN_NOT_FOUND'],
      [{ kind: 'DEBT_PAYOFF', targetCents: undefined, loanId: overdraft }, 'GOAL_LOAN_NOT_FOUND'],
      [{ loanId: other.id }, 'GOAL_INVALID_INPUT'],
      [{ accountId: 'acc-other' }, 'GOAL_ACCOUNT_NOT_FOUND'],
      [{ accountId: 'acc-card' }, 'GOAL_INVALID_INPUT'],
      [{ categoryId: 'cat-x' }, 'GOAL_CATEGORY_NOT_FOUND'],
    ]
    for (const [input, code] of cases) expect(await codeOf(env.create(input))).toBe(code)
    expect(env.goals.goals.size).toBe(0)
  })

  it('dívida sem valor contratado (cheque especial) não vira meta', async () => {
    const env = setup()
    const loan = await env.makeLoan()
    env.loans.loans.set(loan.id, { ...env.loans.loans.get(loan.id)!, principalCents: 0 })
    expect(
      await codeOf(env.create({ kind: 'DEBT_PAYOFF', targetCents: undefined, loanId: loan.id })),
    ).toBe('GOAL_INVALID_INPUT')
  })

  it('atualiza campos, recalcula o status e arquiva', async () => {
    const env = setup()
    const goal = await env.create({ targetCents: 1000 })
    await env.add(goal.id, 500)
    const update = (input: Parameters<typeof updateGoal>[2]) =>
      updateGoal(USER, goal.id, input, env.deps)
    expect((await update({ targetCents: 500, name: 'Novo' })).status).toBe('DONE')
    expect((await update({ targetCents: 900 })).status).toBe('ACTIVE')
    expect(
      await update({ accountId: 'acc-sav', categoryId: 'cat-ok', targetDate: day('2027-01-01') }),
    ).toMatchObject({ accountId: 'acc-sav', categoryId: 'cat-ok', targetDate: '2027-01-01' })
    expect(
      await update({ accountId: null, categoryId: null, targetDate: null, notes: '' }),
    ).toMatchObject({ accountId: null, categoryId: null, targetDate: null, notes: null })
    expect(await codeOf(update({}))).toBe('GOAL_INVALID_INPUT')
    expect(await codeOf(update({ loanId: 'x' }))).toBe('GOAL_INVALID_INPUT')

    await archiveGoal(USER, goal.id, env.deps)
    await archiveGoal(USER, goal.id, env.deps)
    expect(await env.list()).toEqual([])
    expect((await env.list({ includeArchived: true }))[0]!.status).toBe('ARCHIVED')
    expect(await codeOf(update({ name: 'x' }))).toBe('GOAL_NOT_ACTIVE')
    expect(await codeOf(env.add(goal.id, 1))).toBe('GOAL_NOT_ACTIVE')
  })

  it('isola por usuário', async () => {
    const env = setup()
    const goal = await env.create()
    expect((await listGoals(OTHER_USER, {}, env.deps)).goals).toEqual([])
    for (const attempt of [
      updateGoal(OTHER_USER, goal.id, { name: 'x' }, env.deps),
      archiveGoal(OTHER_USER, goal.id, env.deps),
      addContribution(OTHER_USER, goal.id, { amountCents: 1 }, env.deps),
      convertWishToPurchase(OTHER_USER, goal.id, { accountId: 'acc-other' }, env.deps),
    ]) {
      expect(await codeOf(attempt)).toBe('GOAL_NOT_FOUND')
    }
  })
})

describe('aportes', () => {
  it('atualiza poupado, percentual e restante; conclui e reabre', async () => {
    const env = setup()
    const goal = await env.create()
    const first = await env.add(goal.id, 150_000)
    expect(first.goal).toMatchObject({
      savedCents: 150_000,
      status: 'ACTIVE',
      progress: { percent: 25, remainingCents: 450_000 },
    })
    expect(first.transfer).toBeNull()
    expect((await env.add(goal.id, 450_000)).goal).toMatchObject({
      status: 'DONE',
      reached: true,
      progress: { percent: 100 },
    })
    expect((await env.add(goal.id, -1)).goal.status).toBe('ACTIVE')
    expect(await codeOf(env.add(goal.id, -600_000))).toBe('INSUFFICIENT_SAVED')
    expect((await env.list())[0]!.savedCents).toBe(599_999)
  })

  it('rejeita data futura e origem sem transferência', async () => {
    const env = setup()
    const goal = await env.create()
    expect(await codeOf(env.add(goal.id, 1, { date: day('2026-10-06') }))).toBe(
      'GOAL_INVALID_INPUT',
    )
    expect(await codeOf(env.add(goal.id, 1, { fromAccountId: 'acc-a' }))).toBe('GOAL_INVALID_INPUT')
  })

  it('transfere de verdade no aporte e devolve na retirada', async () => {
    const env = setup()
    const goal = await env.create({ accountId: 'acc-sav' })
    const link = { linkTransfer: true, fromAccountId: 'acc-a' }
    const result = await env.add(goal.id, 20_000, link)
    expect(result.transfer).not.toBeNull()
    expect(env.ledger.repo.txnsOf('acc-sav')[0]).toMatchObject({
      amount: 20_000,
      tags: [`meta:${goal.id}`],
      description: 'Aporte: Meta fictícia',
    })
    await env.add(goal.id, -5_000, link)
    expect(env.ledger.repo.txnsOf('acc-sav').map((t) => t.amount)).toEqual([20_000, -5_000])
    expectCacheMatchesLedger(env.ledger.repo)
  })

  it('falha ao montar a resposta não deixa aporte gravado (repetir não duplica)', async () => {
    const { deps, goals } = makeGoalsEnv()
    const goal = await createGoal(
      USER,
      { kind: 'PRIORITY', name: 'sintetico-meta', targetCents: 10_000 },
      deps,
    )
    let calls = 0
    const clock = () => {
      if (++calls > 1) throw new Error('sintetico-visao')
      return deps.clock()
    }
    await expect(
      addContribution(USER, goal.id, { amountCents: 500 }, { ...deps, clock }),
    ).rejects.toThrow('sintetico-visao')
    const retried = await addContribution(USER, goal.id, { amountCents: 500 }, deps)
    expect(retried.goal.savedCents).toBe(500)
    expect(goals).toBeDefined()
  })

  it('falha na transferência não altera a meta', async () => {
    const env = setup()
    const goal = await env.create({ accountId: 'acc-sav' })
    const noAccount = await env.create()
    const link = (fromAccountId?: string) => ({ linkTransfer: true, fromAccountId })
    expect(await codeOf(env.add(goal.id, 100, link()))).toBe('GOAL_INVALID_INPUT')
    expect(await codeOf(env.add(noAccount.id, 100, link('acc-a')))).toBe('GOAL_INVALID_INPUT')
    expect(await codeOf(env.add(goal.id, 100, link('acc-other')))).toBe('GOAL_ACCOUNT_NOT_FOUND')
    expect(await codeOf(env.add(goal.id, 100, link('acc-card')))).toBe('GOAL_INVALID_INPUT')
    expect(await codeOf(env.add(goal.id, 100, link('acc-sav')))).toBe('LEDGER_SAME_ACCOUNT')
    expect(env.ledger.repo.txns.size).toBe(0)
    expect(env.goals.goals.get(goal.id)!.currentCents).toBe(0)
  })
})

describe('quitação', () => {
  it('deriva o progresso e a previsão do contrato', async () => {
    const env = setup()
    const loan = await env.makeLoan()
    const goal = await env.create({
      kind: 'DEBT_PAYOFF',
      targetCents: undefined,
      loanId: loan.id,
      targetDate: day('2027-12-31'),
    })
    expect(goal).toMatchObject({
      targetCents: 1_000_000,
      savedCents: 300_000,
      status: 'ACTIVE',
      progress: { percent: 30, remainingCents: 700_000, etaDate: '2027-05-10', onTrack: true },
    })
    expect(await codeOf(env.add(goal.id, 100))).toBe('GOAL_DERIVED_VALUE')
    expect(await codeOf(updateGoal(USER, goal.id, { targetCents: 1 }, env.deps))).toBe(
      'GOAL_DERIVED_VALUE',
    )
    const second = await env.makeLoan()
    expect((await updateGoal(USER, goal.id, { loanId: second.id }, env.deps)).loanId).toBe(
      second.id,
    )

    env.loans.loans.set(second.id, { ...env.loans.loans.get(second.id)!, status: 'PAID_OFF' })
    expect((await env.list())[0]).toMatchObject({ status: 'DONE', savedCents: 1_000_000 })

    env.loans.loans.delete(second.id)
    expect((await env.list())[0]).toMatchObject({ loanMissing: true, savedCents: 300_000 })
  })
})

describe('prioridades', () => {
  it('reordena três metas e mantém ordem única', async () => {
    const env = setup()
    const ids: string[] = []
    for (const name of ['A', 'B', 'C']) {
      ids.push((await env.create({ kind: 'PRIORITY', name })).id)
    }
    const [a, b, c] = ids as [string, string, string]
    const result = await reorderPriorities(USER, [c, a, b], env.deps)
    expect(result.goals.map((g) => [g.name, g.priority])).toEqual([
      ['C', 1],
      ['A', 2],
      ['B', 3],
    ])
    expect((await env.list()).map((g) => g.name)).toEqual(['C', 'A', 'B'])
    expect(await codeOf(reorderPriorities(USER, [a, b], env.deps))).toBe('GOAL_INVALID_ORDER')
    expect(await codeOf(reorderPriorities(OTHER_USER, [a, b, c], env.deps))).toBe(
      'GOAL_INVALID_ORDER',
    )
    await archiveGoal(USER, c, env.deps)
    await reorderPriorities(USER, [b, a], env.deps)
    const all = await env.list({ includeArchived: true })
    expect(all.map((g) => g.priority).sort()).toEqual([1, 2, 3])
    expect((await env.create({ kind: 'PRIORITY' })).priority).toBe(4)
  })
})

describe('desejo vira compra', () => {
  const wish = (env: ReturnType<typeof setup>) =>
    env.create({ kind: 'WISH', name: 'Fone', targetCents: 90_000, categoryId: 'cat-ok' })
  const buy = (
    env: ReturnType<typeof setup>,
    id: string,
    input: Parameters<typeof convertWishToPurchase>[2],
  ) => convertWishToPurchase(USER, id, input, env.deps)

  it('em conta: lança a despesa uma única vez', async () => {
    const env = setup()
    const goal = await wish(env)
    await env.add(goal.id, 90_000)
    expect((await env.list())[0]).toMatchObject({ status: 'ACTIVE', reached: true })

    const first = await buy(env, goal.id, { accountId: 'acc-a', categoryId: null })
    expect(first).toMatchObject({
      alreadyPurchased: false,
      goal: { status: 'DONE', purchased: true },
    })
    const again = await buy(env, goal.id, { accountId: 'acc-a', categoryId: null })
    expect(again).toMatchObject({ alreadyPurchased: true, transactionIds: first.transactionIds })
    expect(env.ledger.repo.txnsOf('acc-a')).toHaveLength(1)
    expect(env.ledger.repo.txnsOf('acc-a')[0]).toMatchObject({
      amount: -90_000,
      description: 'Fone',
      tags: [`meta:${goal.id}`],
      occurrenceKey: `goal-purchase:${goal.id}`,
    })
    expect(await codeOf(env.add(goal.id, 1))).toBe('GOAL_NOT_ACTIVE')
    expectCacheMatchesLedger(env.ledger.repo)

    env.ledger.repo.txns.clear()
    expect((await buy(env, goal.id, { accountId: 'acc-a' })).transactionIds).toEqual([])
  })

  it('no cartão em 3x: parcelas marcadas, sem duplicar', async () => {
    const env = setup()
    const goal = await env.create({ kind: 'WISH', name: 'Fone', targetCents: 90_000 })
    const input = { accountId: 'acc-card', installmentCount: 3 }
    const first = await buy(env, goal.id, input)
    expect(first.transactionIds).toHaveLength(3)
    expect((await buy(env, goal.id, input)).alreadyPurchased).toBe(true)
    const txns = env.ledger.repo.txnsOf('acc-card')
    expect(txns.map((t) => t.amount)).toEqual([-30_000, -30_000, -30_000])
    expect(txns.every((t) => t.tags.includes(`meta:${goal.id}`))).toBe(true)
    expect(txns.every((t) => Object.keys(t.userLocked).length === 0)).toBe(true)
    expect(env.cards.purchases.size).toBe(1)
    expectCacheMatchesLedger(env.ledger.repo)
  })

  it('falha no lançamento desfaz tudo', async () => {
    const env = setup()
    const goal = await env.create({ kind: 'WISH', name: 'Fone', targetCents: 90_000 })
    env.goals.update = async () => {
      throw new Error('falha injetada')
    }
    await expect(buy(env, goal.id, { accountId: 'acc-card' })).rejects.toThrow('falha injetada')
    expect(env.ledger.repo.txns.size).toBe(0)
    expect(env.cards.purchases.size).toBe(0)
  })

  it('só desejo ativo; valida conta, parcelas e data', async () => {
    const env = setup()
    const reserve = await env.create()
    const goal = await env.create({ kind: 'WISH' })
    expect(await codeOf(buy(env, reserve.id, { accountId: 'acc-a' }))).toBe('GOAL_NOT_WISH')
    expect(await codeOf(buy(env, goal.id, { accountId: 'acc-other' }))).toBe(
      'GOAL_ACCOUNT_NOT_FOUND',
    )
    expect(await codeOf(buy(env, goal.id, { accountId: 'acc-a', installmentCount: 2 }))).toBe(
      'GOAL_INVALID_INPUT',
    )
    expect(await codeOf(buy(env, goal.id, { accountId: 'acc-a', date: day('2026-10-06') }))).toBe(
      'GOAL_INVALID_INPUT',
    )
    expect(await codeOf(buy(env, goal.id, { accountId: 'acc-a', categoryId: 'x' }))).toBe(
      'GOAL_CATEGORY_NOT_FOUND',
    )
    await archiveGoal(USER, goal.id, env.deps)
    expect(await codeOf(buy(env, goal.id, { accountId: 'acc-a' }))).toBe('GOAL_NOT_ACTIVE')
    expect(env.ledger.repo.txns.size).toBe(0)
  })
})
