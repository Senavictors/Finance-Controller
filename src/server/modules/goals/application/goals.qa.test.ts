import { describe, expect, it } from 'vitest'
import { addContribution } from './add-contribution'
import { convertWishToPurchase } from './convert-wish-to-purchase'
import { createGoal, type CreateGoalInput } from './create-goal'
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
      { kind: 'RESERVE', name: 'Meta fictícia', targetCents: 100_000, ...input },
      env.deps,
    )
  return { ...env, create }
}

/** Registra a ordem das chamadas ao repositório (os locks em memória não bloqueiam). */
function trace(env: ReturnType<typeof setup>) {
  const calls: string[] = []
  const repo = env.deps.goals
  for (const name of ['lock', 'lockPriorities', 'find', 'list', 'insert', 'update'] as const) {
    const original = repo[name] as (...args: unknown[]) => Promise<unknown>
    Object.assign(repo, {
      [name]: (...args: unknown[]) => {
        const inTx = args.some((a) => typeof a === 'object' && a !== null && 'onRollback' in a)
        calls.push(inTx ? `${name}:tx` : name)
        return original(...args)
      },
    })
  }
  return calls
}

describe('QA: trava antes de ler, na mesma transação', () => {
  it('aporte, edição e conversão: lock, releitura, escrita', async () => {
    const env = setup()
    const reserve = await env.create()
    const wish = await env.create({ kind: 'WISH' })
    const calls = trace(env)

    await addContribution(USER, reserve.id, { amountCents: 10 }, env.deps)
    expect(calls).toEqual(['lock:tx', 'find:tx', 'update:tx'])

    calls.length = 0
    await updateGoal(USER, reserve.id, { targetCents: 10 }, env.deps)
    expect(calls).toEqual(['find', 'lock:tx', 'find:tx', 'update:tx'])

    calls.length = 0
    await convertWishToPurchase(USER, wish.id, { accountId: 'acc-a' }, env.deps)
    expect(calls).toEqual(['lock:tx', 'find:tx', 'update:tx'])
  })

  it('prioridades: trava do usuário antes de listar', async () => {
    const env = setup()
    const calls = trace(env)
    const goal = await env.create({ kind: 'PRIORITY' })
    expect(calls).toEqual(['lockPriorities:tx', 'list:tx', 'insert:tx'])

    calls.length = 0
    await reorderPriorities(USER, [goal.id], env.deps)
    expect(calls).toEqual(['lockPriorities:tx', 'list:tx', 'update:tx'])
  })
})

describe('QA: dinheiro e datas', () => {
  it('compra em 3x no dia 31 não perde centavo nem pula mês', async () => {
    const env = setup()
    env.deps.clock = () => new Date('2027-01-31T15:00:00.000Z')
    const wish = await env.create({ kind: 'WISH' })
    await convertWishToPurchase(
      USER,
      wish.id,
      { accountId: 'acc-card', installmentCount: 3 },
      env.deps,
    )
    const txns = env.ledger.repo.txnsOf('acc-card')
    expect(txns.reduce((sum, t) => sum + t.amount, 0)).toBe(-100_000)
    expect(txns.map((t) => t.date.toISOString().slice(0, 10))).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
    ])
  })

  it('"hoje" é o dia de São Paulo, mesmo já sendo amanhã em UTC', async () => {
    const env = setup()
    const goal = await env.create()
    env.deps.clock = () => new Date('2026-10-06T02:00:00.000Z')
    const add = (date: string) =>
      addContribution(USER, goal.id, { amountCents: 1, date: day(date) }, env.deps)
    expect(await codeOf(add('2026-10-06'))).toBe('GOAL_INVALID_INPUT')
    expect(await codeOf(add('2026-10-05'))).toBeUndefined()
  })

  it('aporte com transferência não vira receita nem despesa', async () => {
    const env = setup()
    const goal = await env.create({ accountId: 'acc-sav' })
    await addContribution(
      USER,
      goal.id,
      { amountCents: 500, linkTransfer: true, fromAccountId: 'acc-a' },
      env.deps,
    )
    expect([...env.ledger.repo.txns.values()].map((t) => t.kind)).toEqual(['TRANSFER', 'TRANSFER'])
  })
})

describe('QA: isolamento na edição', () => {
  it('rejeita conta, dívida e categoria alheias sem alterar a meta', async () => {
    const env = setup()
    const mine = await env.makeLoan()
    const other = await env.makeLoan(OTHER_USER, 'acc-other')
    const reserve = await env.create()
    const debt = await env.create({ kind: 'DEBT_PAYOFF', targetCents: undefined, loanId: mine.id })

    const update = (id: string, input: Parameters<typeof updateGoal>[2]) =>
      codeOf(updateGoal(USER, id, input, env.deps))
    expect(await update(reserve.id, { accountId: 'acc-other' })).toBe('GOAL_ACCOUNT_NOT_FOUND')
    expect(await update(reserve.id, { categoryId: 'cat-x' })).toBe('GOAL_CATEGORY_NOT_FOUND')
    expect(await update(debt.id, { loanId: other.id })).toBe('GOAL_LOAN_NOT_FOUND')
    expect(env.goals.goals.get(debt.id)!.loanId).toBe(mine.id)
    expect(env.goals.goals.get(reserve.id)!.accountId).toBeNull()
  })
})
