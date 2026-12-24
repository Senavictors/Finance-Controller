import { fromIsoDate } from '../domain/dates'
import { RecurringError } from '../domain/errors'
import { buildMonthlyRRule, clampShortMonths } from '../domain/rrule'
import { signedSeriesAmount, validateSeries, type SeriesKind } from '../domain/series'
import type { NewSeries, RecurringDeps, SeriesRecord } from './ports'
import { loadSeriesAccounts, materializeInUow, resolveToday, type SyncResult } from './shared'

export interface CreateSeriesInput {
  kind: SeriesKind
  name: string
  accountId: string
  toAccountId?: string | null
  categoryId?: string | null
  merchantId?: string | null
  /** Centavos em módulo (> 0); o sinal sai do `kind`. */
  amount: number
  amountTolerancePct?: number
  dayTolerance?: number
  /** Informe `rrule` OU `dayOfMonth` (mensal). */
  rrule?: string
  dayOfMonth?: number | 'LAST'
  dtstart: string
  until?: string | null
  autoConfirm?: boolean
  loanId?: string | null
  incomeRuleId?: string | null
}

export interface SeriesResult {
  series: SeriesRecord
  materialized: SyncResult
}

export function resolveRRule(
  input: { rrule?: string; dayOfMonth?: number | 'LAST' },
  dtstart: string,
): string | undefined {
  if (input.rrule !== undefined && input.dayOfMonth !== undefined) {
    throw new RecurringError('RECURRING_INVALID_INPUT', 'Informe rrule ou dayOfMonth, não ambos.')
  }
  if (input.dayOfMonth !== undefined) return buildMonthlyRRule(input.dayOfMonth)
  return input.rrule === undefined ? undefined : clampShortMonths(input.rrule, dtstart)
}

/** Confere que contas e referências são do usuário e que as contas aceitam lançamentos. */
export async function assertSeriesRefs(
  deps: RecurringDeps,
  series: NewSeries | SeriesRecord,
): Promise<void> {
  for (const accountId of [series.accountId, series.toAccountId]) {
    if (accountId === null) continue
    const account = await deps.repo.findAccount(series.userId, accountId)
    if (!account) {
      throw new RecurringError('RECURRING_ACCOUNT_NOT_FOUND', 'Conta não encontrada.')
    }
    if (account.isArchived) {
      throw new RecurringError('RECURRING_ACCOUNT_ARCHIVED', 'A conta está arquivada.')
    }
    if (
      series.kind === 'TRANSFER' &&
      accountId === series.accountId &&
      account.type === 'CREDIT_CARD'
    ) {
      throw new RecurringError(
        'RECURRING_INVALID_INPUT',
        'Cartão de crédito não pode ser origem de transferência.',
        { field: 'accountId' },
      )
    }
  }
  const ok = await deps.repo.refsExist(series.userId, {
    categoryId: series.categoryId,
    merchantId: series.merchantId,
    loanId: series.loanId,
  })
  if (!ok) {
    throw new RecurringError(
      'RECURRING_REF_NOT_FOUND',
      'Categoria, estabelecimento ou empréstimo não encontrado.',
    )
  }
}

/** Cria a série e materializa os previstos na mesma transação. */
export async function createSeries(
  userId: string,
  input: CreateSeriesInput,
  deps: RecurringDeps,
  opts: { today?: string } = {},
): Promise<SeriesResult> {
  const today = resolveToday(deps, opts.today)
  const rrule = resolveRRule(input, input.dtstart)
  if (rrule === undefined) {
    throw new RecurringError('RECURRING_INVALID_INPUT', 'Informe rrule ou dayOfMonth.')
  }
  const toAccountId = input.toAccountId ?? null
  const until = input.until ?? null
  const fields = {
    kind: input.kind,
    name: input.name.trim(),
    accountId: input.accountId,
    toAccountId,
    amountTolerancePct: input.amountTolerancePct ?? 10,
    dayTolerance: input.dayTolerance ?? 3,
    rrule,
  }
  validateSeries({ ...fields, dtstart: input.dtstart, until })

  const series: NewSeries = {
    ...fields,
    id: deps.newId(),
    userId,
    categoryId: input.categoryId ?? null,
    merchantId: input.merchantId ?? null,
    amount: signedSeriesAmount(input.kind, input.amount),
    dtstart: fromIsoDate(input.dtstart),
    until: until === null ? null : fromIsoDate(until),
    autoConfirm: input.autoConfirm ?? false,
    isActive: true,
    materializedUntil: null,
    incomeRuleId: input.incomeRuleId ?? null,
    loanId: input.loanId ?? null,
  }
  await assertSeriesRefs(deps, series)
  const accounts = await loadSeriesAccounts(deps, series)

  return deps.ledger.runInTransaction({ userId }, async (uow) => {
    const inserted = await deps.repo.insertSeries(series, uow.tx)
    const materialized = await materializeInUow(deps, uow, inserted, accounts, today)
    const stored = (await deps.repo.lockSeries(userId, inserted.id, uow.tx))!
    return { series: stored, materialized }
  })
}
