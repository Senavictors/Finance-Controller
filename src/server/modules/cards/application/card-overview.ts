/**
 * Visão de leitura de um cartão para a tela (FC2-F3-06): compõe resumo, faturas, parcelas por
 * mês e os lançamentos da fatura selecionada. Os totais vêm do domínio (`computeStatementTotals`)
 * sobre o ledger; a tela não calcula dinheiro.
 */
import type { LedgerTxn } from '@/server/modules/ledger'
import { diffInDays } from '../domain/calendar'
import {
  groupInstallmentsByStatement,
  installmentStatementKey,
  type InstallmentMonth,
} from '../domain/installment-months'
import { getStatementStatus } from '../domain/statement-status'
import { splitStatement } from '../domain/statement-split'
import type { StatementTotals } from '../domain/statement-totals'
import type { CardsContext, CardsDeps } from './ports'
import { getCardSummary, listStatements, type CardSummary } from './queries'
import { syncCardStatuses } from './sync-card-statuses'
import {
  cycleForKey,
  listAllTransactions,
  loadCard,
  todayOf,
  type StatementSummary,
} from './shared'

/** Fatura da tela; `id: null` quando o ciclo existe mas ainda não há fatura gravada. */
export type OverviewStatement = Omit<StatementSummary, 'id'> & { id: string | null }

export interface OverviewUpcomingStatement extends StatementSummary {
  /** Parte da fatura que é parcela. */
  installmentsAmount: number
  installmentsCount: number
}

export interface OverviewActivePurchase {
  purchaseId: string
  description: string
  installmentCount: number
  remainingCount: number
  remainingAmount: number
  /** Próxima parcela por vir. */
  nextNumber: number
  nextAmount: number
  /** Fatura da última parcela (término). */
  lastStatementKey: string
  lastDueDate: Date
}

export interface OverviewItem {
  txn: LedgerTxn
  installment: { number: number; count: number } | null
}

export interface CardOverview {
  /** Dia de calendário (fuso de negócio) usado como "hoje". */
  today: Date
  summary: CardSummary
  days: { closingDay: number; dueDay: number }
  /** Fatura do ciclo de hoje. */
  current: OverviewStatement
  /** Faturas posteriores à atual, da mais próxima à mais distante. */
  upcoming: OverviewUpcomingStatement[]
  /** Faturas anteriores à atual, da mais recente à mais antiga. */
  past: StatementSummary[]
  /** Faturas anteriores à atual com valor em aberto, da mais recente à mais antiga. */
  openPrevious: { statements: StatementSummary[]; openTotal: number }
  installmentsByMonth: InstallmentMonth[]
  activePurchases: OverviewActivePurchase[]
  selected: {
    statement: OverviewStatement
    totals: StatementTotals
    items: OverviewItem[]
  }
}

export interface CardOverviewOptions {
  /** `AAAA-MM`; ausente ou desconhecida = fatura atual. */
  statementKey?: string
}

export async function getCardOverview(
  deps: CardsDeps,
  ctx: CardsContext,
  accountId: string,
  options: CardOverviewOptions = {},
): Promise<CardOverview> {
  const card = await loadCard(deps, ctx, accountId)
  const days = { closingDay: card.closingDay, dueDay: card.dueDay }
  // Sincroniza (leitura preguiçosa) antes de montar o resumo.
  await syncCardStatuses(deps, ctx, { accountId })
  // Depois do sync, faturas e compras são lidas uma vez e reaproveitadas pelo resumo.
  const reading = readingOnce(deps)
  const statements = await listStatements(reading, ctx, accountId, { sync: false })
  const summary = await getCardSummary(reading, ctx, accountId)
  const purchases = await reading.repo.listPurchases(ctx.userId, accountId)
  // Compra à vista (1x) não é parcela, mesmo movida de fatura ou com data futura.
  const installmentPurchases = purchases.filter((p) => p.installmentCount >= 2)
  const txns = await deps.ledger.runInTransaction(ctx, (uow) =>
    listAllTransactions(uow, { accountId }),
  )

  const statementKeyByTxn = new Map<string, string>()
  for (const txn of txns) {
    if (txn.statementKey) statementKeyByTxn.set(txn.id, txn.statementKey)
  }

  const currentKey = summary.currentStatementKey
  const current =
    statements.find((s) => s.statementKey === currentKey) ??
    emptyStatement(deps, accountId, cycleForKey(card, currentKey))

  const installmentsByMonth = groupInstallmentsByStatement(installmentPurchases, {
    ...days,
    afterKey: currentKey,
    statementKeyByTxn,
  })
  const monthByKey = new Map(installmentsByMonth.map((month) => [month.statementKey, month]))

  const upcoming = statements
    .filter((s) => s.statementKey > currentKey)
    .map((s) => ({
      ...s,
      installmentsAmount: monthByKey.get(s.statementKey)?.amount ?? 0,
      installmentsCount: monthByKey.get(s.statementKey)?.count ?? 0,
    }))
    .filter((s) => s.total !== 0 || s.predicted > 0 || s.installmentsCount > 0)
    .sort((a, b) => (a.statementKey < b.statementKey ? -1 : 1))
  const past = statements.filter((s) => s.statementKey < currentKey)
  const payableIds = new Set(summary.payable.map((s) => s.id))
  const openStatements = past.filter((s) => payableIds.has(s.id))
  const openPrevious = {
    statements: openStatements,
    openTotal: openStatements.reduce((sum, s) => sum + s.open, 0),
  }

  const today = todayOf(deps)
  const activePurchases: OverviewActivePurchase[] = []
  for (const active of summary.activePurchases) {
    const purchase = installmentPurchases.find((p) => p.id === active.purchaseId)
    const remaining = purchase?.installments.filter(
      (i) => i.advanceId === null && i.originalDate.getTime() > today.getTime(),
    )
    const next = remaining?.[0]
    const last = remaining?.at(-1)
    if (!next || !last) continue
    const lastStatementKey = installmentStatementKey(last, days, statementKeyByTxn)
    activePurchases.push({
      ...active,
      nextNumber: next.installmentNumber,
      nextAmount: next.originalAmount,
      lastStatementKey,
      lastDueDate: cycleForKey(card, lastStatementKey).dueDate,
    })
  }
  activePurchases.sort(
    (a, b) =>
      a.lastStatementKey.localeCompare(b.lastStatementKey) ||
      a.description.localeCompare(b.description, 'pt-BR'),
  )

  const selected =
    statements.find((s) => s.statementKey === options.statementKey) ??
    // A atual pode não estar gravada ainda.
    current

  const installmentByTxn = new Map<string, { number: number; count: number }>()
  for (const purchase of installmentPurchases) {
    for (const i of purchase.installments) {
      installmentByTxn.set(i.ledgerTransactionId, {
        number: i.installmentNumber,
        count: purchase.installmentCount,
      })
    }
  }
  const selectedTxns = selected.id === null ? [] : txns.filter((t) => t.statementId === selected.id)

  return {
    today,
    summary,
    days,
    current,
    upcoming,
    past,
    openPrevious,
    installmentsByMonth,
    activePurchases,
    selected: {
      statement: selected,
      totals: splitStatement(selectedTxns, today).billed,
      items: selectedTxns
        .sort((a, b) => a.date.getTime() - b.date.getTime() || a.id.localeCompare(b.id))
        .map((txn) => ({ txn, installment: installmentByTxn.get(txn.id) ?? null })),
    },
  }
}

/**
 * Dependências com `listStatements` e `listPurchases` (fora de transação) lidos uma única vez.
 * Vale só para a montagem de uma visão: criar depois do sync e descartar em seguida.
 */
function readingOnce(deps: CardsDeps): CardsDeps {
  const repo = Object.create(deps.repo) as CardsDeps['repo']
  let statements: ReturnType<typeof repo.listStatements> | undefined
  let purchases: ReturnType<typeof repo.listPurchases> | undefined
  repo.listStatements = (userId, accountId) =>
    (statements ??= deps.repo.listStatements(userId, accountId))
  repo.listPurchases = (userId, accountId) =>
    (purchases ??= deps.repo.listPurchases(userId, accountId))
  return { ...deps, repo }
}

function emptyStatement(
  deps: CardsDeps,
  accountId: string,
  cycle: ReturnType<typeof cycleForKey>,
): OverviewStatement {
  return {
    id: null,
    accountId,
    statementKey: cycle.statementKey,
    periodStart: cycle.periodStart,
    periodEnd: cycle.periodEnd,
    closingDate: cycle.closingDate,
    dueDate: cycle.dueDate,
    status: getStatementStatus({
      closingDate: cycle.closingDate,
      dueDate: cycle.dueDate,
      totalAmount: 0,
      paidAmount: 0,
      now: deps.clock(),
      timeZone: deps.timeZone,
    }),
    total: 0,
    paid: 0,
    open: 0,
    creditBalance: 0,
    predicted: 0,
    daysToDue: diffInDays(todayOf(deps), cycle.dueDate),
  }
}
