/** Portas das análises de recorrência (FC2-EX-24). Somente leitura, fora a lista de dispensas. */
import type { DebtObligation } from '@/server/modules/debts'

import { todayInZone } from '../domain/dates'
import type {
  RecurrenceAccount,
  RecurrenceLoanInstallment,
  RecurrenceSeries,
  RecurrenceStatement,
  RecurrenceTxn,
} from '../domain/recurrence-data'
import type { SeriesRecord, SeriesRepository } from './ports'

export interface RecurrenceReader {
  /** Todos os lançamentos (inclusive previstos) com data >= `from`. */
  listTransactions(userId: string, filter: { from: string }): Promise<RecurrenceTxn[]>
  listAccounts(userId: string): Promise<RecurrenceAccount[]>
  listCategories(userId: string): Promise<Array<{ id: string; name: string }>>
  listMerchants(userId: string): Promise<Array<{ id: string; name: string }>>
  listStatements(userId: string): Promise<RecurrenceStatement[]>
  /** Parcelas de dívidas ativas e as já pagas. */
  listLoanInstallments(userId: string): Promise<RecurrenceLoanInstallment[]>
  /** Contas ligadas a metas não arquivadas. */
  listGoalAccountIds(userId: string): Promise<string[]>
}

export interface Dismissal {
  chave: string
  /** Hashes que identificam a sugestão dispensada. */
  chaves: string[]
  /** Instante ISO. */
  dismissedAt: string
}

/** Um registro por dispensa: gravar e apagar são atômicos e não tocam nas outras. */
export interface DismissalRepository {
  list(userId: string): Promise<Dismissal[]>
  /** Cria se a `chave` ainda não existe; devolve o registro que ficou gravado. */
  add(userId: string, item: Dismissal): Promise<Dismissal>
  /** `false` se não havia registro com a `chave`. */
  remove(userId: string, chave: string): Promise<boolean>
}

export interface RecurrenceInsightDeps {
  reader: RecurrenceReader
  series: Pick<SeriesRepository, 'listSeries'>
  dismissals: DismissalRepository
  clock: () => Date
  /** O ciclo do Planejar (módulo `budget`). */
  resolveCycle(userId: string, today: string): Promise<{ start: string; end: string }>
  listDebtObligations(
    userId: string,
    options: { until: Date; now: Date },
  ): Promise<DebtObligation[]>
}

/** Histórico lido: cobre duas cobranças anuais e o atraso de uma terceira. */
export const HISTORY_DAYS = 1140

export const resolveDay = (deps: RecurrenceInsightDeps, today?: string) =>
  today ?? todayInZone(deps.clock())

const iso = (date: Date) => date.toISOString().slice(0, 10)

export function toRecurrenceSeries(series: SeriesRecord): RecurrenceSeries {
  return {
    id: series.id,
    name: series.name,
    kind: series.kind,
    accountId: series.accountId,
    toAccountId: series.toAccountId,
    categoryId: series.categoryId,
    merchantId: series.merchantId,
    loanId: series.loanId,
    amountCents: series.amount,
    amountTolerancePct: series.amountTolerancePct,
    dayTolerance: series.dayTolerance,
    rrule: series.rrule,
    dtstart: iso(series.dtstart),
    until: series.until ? iso(series.until) : null,
    autoConfirm: series.autoConfirm,
    isActive: series.isActive,
    materializedUntil: series.materializedUntil ? iso(series.materializedUntil) : null,
  }
}
