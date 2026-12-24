import type { AccountPosition, LedgerTxn } from '@/server/modules/ledger'
import { cardUsage, type CardUsage } from '../domain/card-usage'
import { CardsError } from '../domain/errors'
import { isUpcomingRecurrence } from '../domain/statement-split'
import { suggestPaymentAccount } from '../domain/payment'
import { addMonthsToKey } from '../domain/calendar'
import { getStatementCycle } from '../domain/statement-cycle'
import type { StatementTotals } from '../domain/statement-totals'
import type { CardsContext, CardsDeps, StatementRow } from './ports'
import {
  groupByStatement,
  listAllTransactions,
  liveTotals,
  loadCard,
  summarize,
  todayOf,
  type StatementSummary,
} from './shared'
import { syncCardStatuses } from './sync-card-statuses'

export interface ListStatementsOptions {
  /** Padrão `true`: sincroniza status/vínculos do cartão antes de listar (leitura preguiçosa). */
  sync?: boolean
}

/**
 * Faturas do cartão, da mais recente para a mais antiga. Antes de ler, roda `syncCardStatuses`
 * do cartão (idempotente) para promover status por data e vincular lançamentos sem fatura.
 */
export async function listStatements(
  deps: CardsDeps,
  ctx: CardsContext,
  accountId: string,
  options: ListStatementsOptions = {},
): Promise<StatementSummary[]> {
  await loadCard(deps, ctx, accountId)
  if (options.sync !== false) await syncCardStatuses(deps, ctx, { accountId })
  const rows = await deps.repo.listStatements(ctx.userId, accountId)
  return summarizeAll(deps, rows, await cardTransactions(deps, ctx, accountId))
}

function cardTransactions(
  deps: CardsDeps,
  ctx: CardsContext,
  accountId: string,
): Promise<LedgerTxn[]> {
  return deps.ledger.runInTransaction(ctx, (uow) => listAllTransactions(uow, { accountId }))
}

function summarizeAll(
  deps: CardsDeps,
  rows: readonly StatementRow[],
  transactions: readonly LedgerTxn[],
): StatementSummary[] {
  const grouped = groupByStatement(transactions)
  return rows.map((row) => summarize(deps, row, grouped.get(row.id) ?? []))
}

export interface StatementDetail {
  statement: StatementSummary
  /** Componentes dos totais (cobranças, créditos, pago...): o que a UI explica ao usuário. */
  totals: StatementTotals
  /** Lançamentos da fatura (compras, estornos, pagamentos), por data. */
  items: LedgerTxn[]
  /** Ids de `items` que são previstos (recorrência ainda não cobrada): fora dos totais. */
  predictedIds: string[]
  card: { id: string; name: string }
  /** Conta sugerida para pagar (maior disponível); `null` sem candidata ou sem valor em aberto. */
  suggestedPaymentAccountId: string | null
}

/**
 * Detalhe da fatura calculado AO VIVO a partir do ledger (fonte de verdade): itens, totais,
 * `open`, `creditBalance`, dias para vencer e conta sugerida para o pagamento.
 */
export async function getStatementDetail(
  deps: CardsDeps,
  ctx: CardsContext,
  statementId: string,
): Promise<StatementDetail> {
  return deps.ledger.runInTransaction(ctx, async (uow) => {
    const row = await deps.repo.findStatement(ctx.userId, statementId, uow.tx)
    if (!row) throw new CardsError('STATEMENT_NOT_FOUND', 'Fatura não encontrada.')
    const card = await deps.repo.findAccount(ctx.userId, row.accountId, uow.tx)
    if (!card) throw new CardsError('CARD_NOT_FOUND', 'Cartão de crédito não encontrado.')

    const items = await listAllTransactions(uow, { statementId: row.id })
    const { totals } = liveTotals(deps, row, items)
    const today = todayOf(deps)

    let suggestedPaymentAccountId: string | null = null
    if (totals.open > 0) {
      const accounts = await deps.repo.listAccounts(ctx.userId, uow.tx)
      const candidates = []
      for (const account of accounts) {
        if (account.type === 'CREDIT_CARD' || account.isArchived) continue
        const position = await uow.getAccountPosition(account.id)
        candidates.push({
          id: account.id,
          type: account.type,
          isArchived: account.isArchived,
          current: position.current,
          overdraftLimit: account.overdraftLimit,
        })
      }
      suggestedPaymentAccountId = suggestPaymentAccount(candidates)?.id ?? null
    }

    return {
      statement: summarize(deps, row, items),
      totals,
      items: [...items].sort(
        (a, b) => a.date.getTime() - b.date.getTime() || (a.id < b.id ? -1 : 1),
      ),
      predictedIds: items.filter((t) => isUpcomingRecurrence(t, today)).map((t) => t.id),
      card: { id: card.id, name: card.name },
      suggestedPaymentAccountId,
    }
  })
}

export interface ActivePurchase {
  purchaseId: string
  description: string
  installmentCount: number
  /** Parcelas ainda por vir (data original depois de hoje e não antecipadas). */
  remainingCount: number
  /** Soma das parcelas por vir, centavos. */
  remainingAmount: number
}

export interface CardSummary {
  accountId: string
  name: string
  /** `creditLimit`. */
  limit: number
  /** Dívida em aberto: faturas não pagas e compras sem fatura, com parcelas futuras (RN-09). */
  used: number
  available: number
  /** Quanto passou do limite (informativo). */
  excess: number
  position: AccountPosition
  /** Fatura em que uma compra de hoje cai, se já existir. */
  currentStatement: StatementSummary | null
  currentStatementKey: string
  nextStatement: StatementSummary | null
  nextStatementKey: string
  /** Faturas fechadas com valor em aberto (a pagar), por vencimento. */
  payable: StatementSummary[]
  activePurchases: ActivePurchase[]
  /** Soma das parcelas por vir de todas as compras ativas. */
  installmentsRemainingAmount: number
}

/**
 * Limite usado, disponível e excedente de um cartão: o mesmo número para Cartões, Contas e
 * tools. Não exige fechamento/vencimento configurados.
 */
export async function getCardUsage(
  deps: CardsDeps,
  ctx: CardsContext,
  accountId: string,
  limit: number,
): Promise<CardUsage> {
  const transactions = await cardTransactions(deps, ctx, accountId)
  return cardUsage({ limit, today: todayOf(deps), transactions })
}

/** Resumo do cartão para a tela: limite, usado, disponível, fatura atual/próxima e parcelas ativas. */
export async function getCardSummary(
  deps: CardsDeps,
  ctx: CardsContext,
  accountId: string,
): Promise<CardSummary> {
  const card = await loadCard(deps, ctx, accountId)
  const today = todayOf(deps)
  const position = await deps.ledger.getAccountPosition(ctx, accountId)
  const statements = await deps.repo.listStatements(ctx.userId, accountId)
  const transactions = await cardTransactions(deps, ctx, accountId)
  const summaries = summarizeAll(deps, statements, transactions)
  const usage = cardUsage({ limit: position.usage.limit, today, transactions })

  const currentKey = getStatementCycle({
    purchaseDate: today,
    closingDay: card.closingDay,
    dueDay: card.dueDay,
  }).statementKey
  const nextKey = addMonthsToKey(currentKey, 1)

  const purchases = await deps.repo.listPurchases(ctx.userId, accountId)
  const activePurchases: ActivePurchase[] = []
  for (const purchase of purchases) {
    const remaining = purchase.installments.filter(
      (i) => i.advanceId === null && i.originalDate.getTime() > today.getTime(),
    )
    if (remaining.length === 0) continue
    activePurchases.push({
      purchaseId: purchase.id,
      description: purchase.description,
      installmentCount: purchase.installmentCount,
      remainingCount: remaining.length,
      remainingAmount: remaining.reduce((sum, i) => sum + i.originalAmount, 0),
    })
  }

  return {
    accountId,
    name: card.name,
    limit: position.usage.limit,
    used: usage.used,
    available: usage.available,
    excess: usage.excess,
    position,
    currentStatement: summaries.find((s) => s.statementKey === currentKey) ?? null,
    currentStatementKey: currentKey,
    nextStatement: summaries.find((s) => s.statementKey === nextKey) ?? null,
    nextStatementKey: nextKey,
    payable: summaries
      .filter((s) => (s.status === 'CLOSED' || s.status === 'OVERDUE') && s.open > 0)
      .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime()),
    activePurchases,
    installmentsRemainingAmount: activePurchases.reduce((sum, p) => sum + p.remainingAmount, 0),
  }
}
