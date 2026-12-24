import { day, makeLedgerEnv, OTHER_USER, USER } from '@/server/modules/ledger/testing'
import { InMemorySeriesRepository } from '../infra/in-memory-series-repository'
import type { CreateSeriesInput } from './create-series'
import type { RecurringDeps } from './ports'

export { day, OTHER_USER, USER }

export function makeRecurringEnv(now = '2026-10-05T12:00:00.000Z') {
  const ledger = makeLedgerEnv()
  const clock = { now: new Date(now) }
  const repo = new InMemorySeriesRepository(() => clock.now)
  for (const account of ledger.repo.accounts.values()) repo.accounts.set(account.id, account)
  let seq = 0
  const deps: RecurringDeps = {
    repo,
    ledger: ledger.svc,
    clock: () => clock.now,
    newId: () => `series-${++seq}`,
  }
  return { ledger, repo, deps, clock }
}

export type RecurringEnv = ReturnType<typeof makeRecurringEnv>

export const bill = (over: Partial<CreateSeriesInput> = {}): CreateSeriesInput => ({
  kind: 'BILL',
  name: 'Operadora Alfa',
  accountId: 'acc-a',
  amount: 10_000,
  dayOfMonth: 8,
  dtstart: '2026-10-08',
  ...over,
})

export const txnsOf = (env: RecurringEnv, accountId = 'acc-a') =>
  env.ledger.repo.txnsOf(accountId).sort((a, b) => a.date.getTime() - b.date.getTime())

export const isoDates = (env: RecurringEnv, accountId = 'acc-a') =>
  txnsOf(env, accountId).map((t) => t.date.toISOString().slice(0, 10))
