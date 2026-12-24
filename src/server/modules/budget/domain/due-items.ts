/**
 * Monta os itens previstos da engine Disponível a partir das leituras de cada módulo, sem dupla
 * contagem (FC2-F3-02; ADR-021 regra 4). Puro. Ver `docs/domain/disponivel.md`.
 */
import type { DueItem } from './available.types'
import { addCalendarDays } from './cash-series'
import { daysBetween } from './cycle'
import { byDueDate } from './squeeze'

/** Distância máxima (dias) entre o previsto e a parcela mensal que ele representa. */
export const INSTALLMENT_MATCH_DAYS = 16
/** Distância máxima (dias) entre um pagamento previsto sem vínculo e a fatura que ele paga. */
export const PAYMENT_MATCH_DAYS = 15

/** Lançamento `PLANNED` de uma conta de caixa (valor ASSINADO). */
export interface PlannedRow {
  id: string
  accountId: string
  amountCents: number
  date: string
  description: string
  occurrenceKey: string | null
  series: {
    kind: string
    loanId: string | null
    incomeRuleId: string | null
    dayTolerance: number
  } | null
  /** Parcela de empréstimo ligada diretamente ao lançamento. */
  loanLink: { loanId: string; number: number } | null
  /** Outra perna, em transferências e pagamentos de fatura. */
  counterpart: { accountId: string; statementId: string | null } | null
}

export interface StatementDue {
  id: string
  accountId: string
  cardName: string
  dueDate: string
  totalCents: number
  paidCents: number
}

export interface InstallmentRef {
  loanId: string
  number: number
  dueDate: string
}

export interface ObligationDue extends InstallmentRef {
  loanName: string
  installmentCount: number | null
  amountDueNowCents: number
}

export interface DueItemSources {
  today: string
  /** Último dia que interessa: `max(fim do ciclo, próxima renda)`. */
  horizon: string
  cashAccountIds: readonly string[]
  planned: readonly PlannedRow[]
  statements: readonly StatementDue[]
  obligations: readonly ObligationDue[]
  /** Parcelas já pagas ou ignoradas: o previsto delas deixa de valer. */
  settled: readonly InstallmentRef[]
}

export function isIncomeRow(
  row: Pick<PlannedRow, 'amountCents' | 'occurrenceKey' | 'series'>,
): boolean {
  return (
    row.amountCents > 0 &&
    (row.occurrenceKey?.startsWith('income:') === true ||
      row.series?.kind === 'INCOME' ||
      (row.series?.incomeRuleId ?? null) !== null)
  )
}

const refKey = (ref: { loanId: string; number: number }) => `${ref.loanId}#${ref.number}`
const distance = (a: string, b: string) => Math.abs(daysBetween(a, b))

/** Casa previstos com parcelas: vínculo direto primeiro, depois os pares mais próximos. */
function matchInstallments(
  planned: readonly PlannedRow[],
  refs: readonly InstallmentRef[],
): Map<string, InstallmentRef> {
  const matches = new Map<string, InstallmentRef>()
  const used = new Set<string>()
  const byKey = new Map(refs.map((ref) => [refKey(ref), ref]))
  // Só saídas representam uma parcela: a liberação do empréstimo não pode cobrir a dívida.
  const outflows = planned.filter((row) => row.amountCents < 0)
  for (const row of outflows) {
    if (!row.loanLink) continue
    const ref = byKey.get(refKey(row.loanLink))
    if (ref && !used.has(refKey(ref))) {
      matches.set(row.id, ref)
      used.add(refKey(ref))
    }
  }

  const byLoan = new Map<string, InstallmentRef[]>()
  for (const ref of refs) byLoan.set(ref.loanId, [...(byLoan.get(ref.loanId) ?? []), ref])
  const pairs = outflows.flatMap((row) =>
    (byLoan.get(row.series?.loanId ?? '') ?? []).map((ref) => ({
      row,
      ref,
      days: distance(row.date, ref.dueDate),
    })),
  )
  pairs.sort(
    (a, b) =>
      a.days - b.days ||
      a.ref.dueDate.localeCompare(b.ref.dueDate) ||
      a.row.id.localeCompare(b.row.id),
  )
  for (const { row, ref, days } of pairs) {
    if (days > INSTALLMENT_MATCH_DAYS || matches.has(row.id) || used.has(refKey(ref))) continue
    matches.set(row.id, ref)
    used.add(refKey(ref))
  }
  return matches
}

/**
 * Pagamentos de fatura sem vínculo (estimativa de série) substituídos por uma fatura conhecida.
 * Cada fatura absorve uma estimativa só, a mais próxima: a do mês sem fatura continua valendo.
 */
function replacedEstimates(sources: DueItemSources, cash: ReadonlySet<string>): Set<string> {
  const pairs = sources.planned.flatMap((row) => {
    const { counterpart } = row
    if (!cash.has(row.accountId) || row.amountCents >= 0) return []
    if (!counterpart || counterpart.statementId !== null) return []
    return sources.statements
      .filter((s) => s.accountId === counterpart.accountId && s.totalCents > 0)
      .map((s) => ({
        rowId: row.id,
        date: row.date,
        statementId: s.id,
        days: distance(s.dueDate, row.date),
      }))
      .filter((pair) => pair.days <= PAYMENT_MATCH_DAYS)
  })
  pairs.sort(
    (a, b) =>
      a.days - b.days ||
      a.date.localeCompare(b.date) || // empate: o pagamento anterior ao vencimento
      a.rowId.localeCompare(b.rowId) ||
      a.statementId.localeCompare(b.statementId),
  )
  const rows = new Set<string>()
  const used = new Set<string>()
  for (const { rowId, statementId } of pairs) {
    if (rows.has(rowId) || used.has(statementId)) continue
    rows.add(rowId)
    used.add(statementId)
  }
  return rows
}

export function buildDueItems(sources: DueItemSources): DueItem[] {
  const { today, horizon } = sources
  const cash = new Set(sources.cashAccountIds)
  const statementById = new Map(sources.statements.map((s) => [s.id, s]))
  const open = new Map(sources.obligations.map((o) => [refKey(o), o]))
  const matches = matchInstallments(sources.planned, [...sources.obligations, ...sources.settled])
  const covered = new Set<string>()
  const replaced = replacedEstimates(sources, cash)
  const items = new Map<string, DueItem>()

  const add = (item: Omit<DueItem, 'isOverdue'>) => {
    if (item.date > horizon) return
    items.set(`${item.source}:${item.id}`, { ...item, isOverdue: item.date < today })
  }

  for (const row of sources.planned) {
    if (!cash.has(row.accountId) || row.amountCents === 0) continue
    // Transferência entre contas próprias de caixa soma zero.
    if (row.counterpart && cash.has(row.counterpart.accountId)) continue

    if (replaced.has(row.id)) continue // pagamento estimado (série): vale a fatura

    let date = row.date
    const statementId = row.counterpart?.statementId ?? null
    const linked = statementId === null ? undefined : statementById.get(statementId)
    // A fatura já desconta este pagamento; ele não pode cair depois do vencimento.
    if (linked && linked.dueDate < date) date = linked.dueDate

    const match = matches.get(row.id)
    if (match) {
      const obligation = open.get(refKey(match))
      if (!obligation) continue // parcela já paga ou ignorada
      covered.add(refKey(match))
      // O previsto não adia a obrigação para depois do vencimento da parcela.
      if (obligation.dueDate < date) date = obligation.dueDate
    }

    const isOutflow = row.amountCents < 0
    const isTax =
      isOutflow && (row.occurrenceKey?.startsWith('das:') === true || row.series?.kind === 'TAX')
    const isInstallment =
      isOutflow && (match !== undefined || row.series?.kind === 'LOAN_INSTALLMENT')
    add({
      id: row.id,
      source: isTax ? 'TAX' : isInstallment ? 'LOAN_INSTALLMENT' : 'PLANNED_TX',
      kind: isOutflow ? 'OUTFLOW' : 'INFLOW',
      date,
      amountCents: Math.abs(row.amountCents),
      label: row.description,
    })
  }

  for (const statement of sources.statements) {
    const amountCents = statement.totalCents - statement.paidCents
    if (amountCents <= 0) continue
    add({
      id: statement.id,
      source: 'STATEMENT',
      kind: 'OUTFLOW',
      date: statement.dueDate,
      amountCents,
      label: `Fatura ${statement.cardName}`,
    })
  }

  for (const obligation of sources.obligations) {
    if (covered.has(refKey(obligation)) || obligation.amountDueNowCents <= 0) continue
    const of = obligation.installmentCount ? `/${obligation.installmentCount}` : ''
    add({
      id: refKey(obligation),
      source: 'LOAN_INSTALLMENT',
      kind: 'OUTFLOW',
      date: obligation.dueDate,
      amountCents: obligation.amountDueNowCents,
      label: `${obligation.loanName} (${obligation.number}${of})`,
    })
  }

  return [...items.values()].sort(byDueDate)
}

/** Margem de leitura além do horizonte, para casar previstos, faturas e parcelas na borda. */
export function readLimit(horizon: string): string {
  return addCalendarDays(horizon, INSTALLMENT_MATCH_DAYS)
}
