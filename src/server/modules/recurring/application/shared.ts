import type {
  LedgerTxn,
  LedgerUnitOfWork,
  ListTransactionsInput,
  TxnPage,
  UpsertPlannedInput,
} from '@/server/modules/ledger'
import { addDays, fromIsoDate, maxIso, toIsoDate, todayInZone } from '../domain/dates'
import { RecurringError } from '../domain/errors'
import {
  MATERIALIZATION_HORIZON_DAYS,
  occurrenceDateOf,
  occurrenceKeyFor,
  occurrencePrefix,
  planMaterialization,
  seriesOccurrences,
  type SeriesSchedule,
} from '../domain/materialize'
import type { RecurringDeps, SeriesRecord } from './ports'

/**
 * Ocorrência que o `autoConfirm` efetivou e que ainda não representa um lançamento real. Sem coluna
 * própria: o confirmado automático não tem `userLocked` nem `importHash`; o casamento e a edição
 * manual sempre deixam um dos dois.
 */
export function isUnlinkedAutoConfirmed(txn: LedgerTxn, series: SeriesRecord | undefined): boolean {
  return (
    series?.autoConfirm === true &&
    txn.status === 'CLEARED' &&
    txn.source === 'RECURRING' &&
    txn.occurrenceKey?.startsWith(occurrencePrefix(series.id)) === true &&
    txn.importHash === null &&
    !Object.values(txn.userLocked).some(Boolean)
  )
}

/**
 * Ocorrência de série que ainda não representa um lançamento real, mesmo fora de `PLANNED`
 * (FC2-EX-13): a sincronização do cartão promove por data (`PENDING`, e `CLEARED` quando a fatura
 * fecha) sem cobrança do banco. Critério só por dados: origem `RECURRING`, chave da própria série e
 * sem `importHash` (o casamento deixa `importHash` ou trava a data). Em `CLEARED`, data ou valor
 * travados indicam confirmação do dono; fora do cartão e sem `autoConfirm`, `CLEARED` só vem de
 * confirmação manual. `RECONCILED` nunca.
 */
export function isAwaitingRealCharge(txn: LedgerTxn, series?: SeriesRecord): boolean {
  if (isUnlinkedAutoConfirmed(txn, series)) return true
  if (txn.seriesId === null || txn.source !== 'RECURRING' || txn.importHash !== null) return false
  if (txn.occurrenceKey?.startsWith(occurrencePrefix(txn.seriesId)) !== true) return false
  if (txn.status === 'PENDING') return true
  if (txn.status !== 'CLEARED' || txn.userLocked.amount || txn.userLocked.date) return false
  return txn.statementId !== null || txn.kind === 'CARD_PAYMENT'
}

export function resolveToday(deps: Pick<RecurringDeps, 'clock'>, today?: string): string {
  if (today === undefined) return todayInZone(deps.clock())
  fromIsoDate(today)
  return today
}

export function scheduleOf(series: SeriesRecord): SeriesSchedule & {
  materializedUntil: string | null
  isActive: boolean
} {
  return {
    rrule: series.rrule,
    dtstart: toIsoDate(series.dtstart),
    until: series.until ? toIsoDate(series.until) : null,
    materializedUntil: series.materializedUntil ? toIsoDate(series.materializedUntil) : null,
    isActive: series.isActive,
  }
}

export async function listAll(
  list: (input: ListTransactionsInput) => Promise<TxnPage>,
  filter: ListTransactionsInput,
): Promise<LedgerTxn[]> {
  const items: LedgerTxn[] = []
  let cursor: string | undefined
  for (;;) {
    const page = await list({ ...filter, limit: 1000, cursor })
    items.push(...page.items)
    if (page.nextCursor === null) return items
    cursor = page.nextCursor
  }
}

/** Uma transferência é um par; a perna de origem (negativa) representa o par. */
export function isOriginLeg(txn: LedgerTxn): boolean {
  return txn.transferId === null || txn.amount < 0
}

/**
 * Serializa quem mexe no mesmo previsto (matching, confirmação, job): advisory lock do ledger
 * sobre a `occurrenceKey` e um sentinela por id. Chamar ANTES de qualquer escrita na `fn`; depois
 * dele, reler o lançamento.
 */
export async function lockPlanned(
  uow: LedgerUnitOfWork,
  txns: ReadonlyArray<{ id: string; occurrenceKey: string | null }>,
): Promise<void> {
  await uow.lockOccurrenceKeys(
    txns.flatMap((t) => [`match:${t.id}`, ...(t.occurrenceKey ? [t.occurrenceKey] : [])]),
  )
}

export async function requireTxn(uow: LedgerUnitOfWork, id: string): Promise<LedgerTxn> {
  const txn = await uow.findTransaction(id)
  if (!txn) throw new RecurringError('RECURRING_TXN_NOT_FOUND', 'Lançamento não encontrado.')
  return txn
}

export interface SyncResult {
  created: number
  updated: number
  removed: number
}

/** Renda MEI é materializada pelo módulo `income` (RN-12): aqui é ignorada para não duplicar. */
export function isMaterializedHere(series: SeriesRecord): boolean {
  return series.isActive && series.incomeRuleId === null
}

function plannedInput(series: SeriesRecord, date: string): UpsertPlannedInput {
  return {
    accountId: series.accountId,
    kind: series.kind === 'INCOME' ? 'INCOME' : 'EXPENSE',
    amount: Math.abs(series.amount),
    date: fromIsoDate(date),
    description: series.name,
    categoryId: series.categoryId,
    merchantId: series.merchantId,
    seriesId: series.id,
    occurrenceKey: occurrenceKeyFor(series.id, date),
    source: 'RECURRING',
  }
}

async function createTransfers(
  uow: LedgerUnitOfWork,
  series: SeriesRecord,
  destinationIsCard: boolean,
  dates: readonly string[],
): Promise<number> {
  for (const date of dates) {
    await uow.createTransfer({
      kind: destinationIsCard ? 'CARD_PAYMENT' : 'TRANSFER',
      sourceAccountId: series.accountId,
      destinationAccountId: series.toAccountId!,
      amount: Math.abs(series.amount),
      date: fromIsoDate(date),
      description: series.name,
      status: 'PLANNED',
      source: 'RECURRING',
      outgoing: { seriesId: series.id, occurrenceKey: occurrenceKeyFor(series.id, date) },
      incoming: { seriesId: series.id },
    })
  }
  return dates.length
}

async function originLegs(uow: LedgerUnitOfWork, seriesId: string): Promise<LedgerTxn[]> {
  return listAll((input) => uow.listTransactions(input), {
    occurrenceKeyPrefix: occurrencePrefix(seriesId),
  })
}

export interface SeriesAccounts {
  destinationIsCard: boolean
  /** Alguma conta da série está arquivada: não gera previstos. */
  archived: boolean
}

export async function loadSeriesAccounts(
  deps: Pick<RecurringDeps, 'repo'>,
  series: Pick<SeriesRecord, 'userId' | 'accountId' | 'toAccountId'>,
): Promise<SeriesAccounts> {
  const source = await deps.repo.findAccount(series.userId, series.accountId)
  const destination = series.toAccountId
    ? await deps.repo.findAccount(series.userId, series.toAccountId)
    : null
  return {
    destinationIsCard: destination?.type === 'CREDIT_CARD',
    archived: !!source?.isArchived || !!destination?.isArchived,
  }
}

/**
 * Cria as ocorrências que faltam até o horizonte. A série já deve estar travada (`lockSeries`)
 * e esta deve ser a primeira escrita do ledger na `fn`.
 */
export async function materializeInUow(
  deps: RecurringDeps,
  uow: LedgerUnitOfWork,
  series: SeriesRecord,
  accounts: SeriesAccounts,
  today: string,
): Promise<SyncResult> {
  const result: SyncResult = { created: 0, updated: 0, removed: 0 }
  if (!isMaterializedHere(series) || accounts.archived) return result

  const plan = planMaterialization(scheduleOf(series), { today })
  if (plan.materializedUntil === null) return result

  if (plan.dates.length > 0) {
    await uow.lockOccurrenceKeys(plan.dates.map((d) => occurrenceKeyFor(series.id, d)))
    const existing = new Set((await originLegs(uow, series.id)).map((t) => t.occurrenceKey))
    const missing = plan.dates.filter((d) => !existing.has(occurrenceKeyFor(series.id, d)))
    if (series.kind === 'TRANSFER') {
      result.created = await createTransfers(uow, series, accounts.destinationIsCard, missing)
    } else if (missing.length > 0) {
      const created = await uow.upsertPlannedBatch(missing.map((d) => plannedInput(series, d)))
      result.created = created.filter((r) => r.action === 'CREATED').length
    }
  }

  await deps.repo.updateSeries(
    series.userId,
    series.id,
    { materializedUntil: fromIsoDate(plan.materializedUntil) },
    uow.tx,
  )
  return result
}

/**
 * Depois de editar a série (RN-09): refaz só os previstos futuros ainda `PLANNED` (data da
 * ocorrência >= hoje). Atualiza no lugar (campos em `userLocked` ficam), cria os novos e apaga
 * os que a regra deixou de gerar. Casados/confirmados e atrasados não são tocados.
 */
export async function rematerializeInUow(
  deps: RecurringDeps,
  uow: LedgerUnitOfWork,
  series: SeriesRecord,
  accounts: SeriesAccounts,
  today: string,
): Promise<SyncResult> {
  const result: SyncResult = { created: 0, updated: 0, removed: 0 }
  if (series.incomeRuleId !== null) return result

  const before = await originLegs(uow, series.id)
  const future = before.filter((t) => {
    const date = occurrenceDateOf(series.id, t.occurrenceKey)
    return t.status === 'PLANNED' && date !== null && date >= today
  })

  const schedule = scheduleOf(series)
  let horizon = addDays(today, MATERIALIZATION_HORIZON_DAYS)
  for (const t of future) {
    horizon = maxIso(horizon, occurrenceDateOf(series.id, t.occurrenceKey)!)
  }
  const dates =
    series.isActive && !accounts.archived
      ? seriesOccurrences(schedule, maxIso(schedule.dtstart, today), horizon)
      : []
  const expected = new Set(dates.map((d) => occurrenceKeyFor(series.id, d)))
  await uow.lockOccurrenceKeys([...expected, ...future.map((t) => t.occurrenceKey!)])

  const isLocked = (t: LedgerTxn) => Object.values(t.userLocked).some(Boolean)

  if (series.kind === 'TRANSFER') {
    // Contas de um par são imutáveis no ledger: recria os não editados pelo usuário.
    for (const t of future.filter((t) => !isLocked(t))) {
      await uow.deleteTransaction(t.id)
      result.removed += 1
    }
    const existing = new Set((await originLegs(uow, series.id)).map((t) => t.occurrenceKey))
    const missing = dates.filter((d) => !existing.has(occurrenceKeyFor(series.id, d)))
    result.created = await createTransfers(uow, series, accounts.destinationIsCard, missing)
  } else {
    if (dates.length > 0) {
      const upserts = await uow.upsertPlannedBatch(dates.map((d) => plannedInput(series, d)))
      result.created = upserts.filter((r) => r.action === 'CREATED').length
      result.updated = upserts.filter((r) => r.action === 'UPDATED').length
    }
    for (const t of future) {
      if (expected.has(t.occurrenceKey!) || isLocked(t)) continue
      await uow.deleteTransaction(t.id)
      result.removed += 1
    }
  }

  const materializedUntil = schedule.until && schedule.until < horizon ? schedule.until : horizon
  await deps.repo.updateSeries(
    series.userId,
    series.id,
    { materializedUntil: series.isActive ? fromIsoDate(materializedUntil) : null },
    uow.tx,
  )
  return result
}
