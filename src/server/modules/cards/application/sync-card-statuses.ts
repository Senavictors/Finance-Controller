import type { LedgerTxn, LedgerUnitOfWork } from '@/server/modules/ledger'
import type { CardsContext, CardsDeps, StatementRow } from './ports'
import {
  cycleFor,
  draftStatement,
  ensureStatementsInOrder,
  listAllTransactions,
  loadCard,
  todayOf,
  type ConfiguredCard,
  type StatementSummary,
} from './shared'
import {
  LINKABLE_KINDS,
  promoteStatuses,
  promotionFor,
  refreshAllStatements,
} from './statement-maintenance'

/**
 * Lançamentos por transação no vínculo/promoção. Cada um custa várias idas ao banco (cerca de
 * 4 para vincular e mais 7 para promover); 100 cabem com folga nos 15 s da transação do ledger.
 */
export const SYNC_BATCH_SIZE = 100

export interface SyncCardStatusesInput {
  /** Só este cartão; omitido = todos os cartões ativos e configurados do usuário. */
  accountId?: string
}

export interface CardSyncReport {
  accountId: string
  /** Lançamentos sem fatura que ganharam fatura do ciclo da própria data. */
  linked: number
  promotedToPending: number
  promotedToCleared: number
  /** Faturas cujo total/pago/status mudou. */
  statementsUpdated: number
  statements: StatementSummary[]
}

export interface SyncCardStatusesResult {
  /** Dia de calendário (fuso de negócio) usado como "hoje". */
  today: Date
  cards: CardSyncReport[]
}

/**
 * Sincroniza faturas e status dos cartões por data (idempotente; chamável por job ou por leitura):
 * 1. **Vincula** lançamentos de cartão sem fatura (ex.: criados pelo lançamento rápido ou
 *    importados) à fatura do ciclo da própria data, criando a fatura se faltar. Usa
 *    `setTransactionLinks(..., { actor: 'SYSTEM' })`: `userLocked.statement` (lançamento movido
 *    pelo usuário) vence. Lançamentos que já têm fatura não são reatribuídos (faturas passadas
 *    ficam intactas quando o dia de fechamento muda).
 * 2. **Promove** status: `PLANNED -> PENDING` quando `date <= hoje`, `PENDING -> CLEARED`
 *    quando a fatura fecha (e `PLANNED -> CLEARED` se já nasceu em fatura fechada); pagamentos de
 *    fatura `PLANNED` viram `CLEARED` quando a data chega. Nunca rebaixa nem toca em `RECONCILED`.
 * 3. **Recalcula** em lote `totalAmount`/`paidAmount`/`status` das faturas do cartão a partir do
 *    ledger (uma passada por cartão, sem N+1).
 *
 * Não é atômico: a criação das faturas ausentes, cada lote de `SYNC_BATCH_SIZE` lançamentos e
 * o recálculo final são transações separadas, para o primeiro vínculo de um histórico importado
 * não estourar o timeout. Como tudo é idempotente, uma falha no meio mantém o que foi feito e a
 * próxima execução continua. Cada lote e o recálculo travam todas as faturas do cartão ANTES de
 * reler e escrever.
 */
export async function syncCardStatuses(
  deps: CardsDeps,
  ctx: CardsContext,
  input: SyncCardStatusesInput = {},
): Promise<SyncCardStatusesResult> {
  const today = todayOf(deps)
  const accounts = input.accountId
    ? [await loadCard(deps, ctx, input.accountId)]
    : (await deps.repo.listActiveCards(ctx.userId)).filter(
        (account): account is ConfiguredCard =>
          account.creditLimit != null && account.closingDay != null && account.dueDay != null,
      )

  const cards: CardSyncReport[] = []
  for (const card of accounts) cards.push(await syncCard(deps, ctx, card, today))
  return { today, cards }
}

async function syncCard(
  deps: CardsDeps,
  ctx: CardsContext,
  card: ConfiguredCard,
  today: Date,
): Promise<CardSyncReport> {
  // Fase 1: cria (e confirma) as faturas dos lançamentos sem fatura e lista o que falta fazer.
  const pending = await deps.ledger.runInTransaction(ctx, async (uow) => {
    const txns = await listAllTransactions(uow, { accountId: card.id })
    if (txns.length === 0) return []
    const drafts = txns
      .filter((txn) => needsLinking(txn))
      .map((txn) => draftStatement(ctx, card, cycleFor(card, txn.date), deps.uuid()))
    if (drafts.length > 0) await ensureStatementsInOrder(deps, uow, ctx, drafts)
    const rows = await deps.repo.listStatements(ctx.userId, card.id, uow.tx)
    const byId = new Map(rows.map((row) => [row.id, row]))
    return txns
      .filter(
        (txn) =>
          needsLinking(txn) || promotionFor(txn, byId.get(txn.statementId ?? ''), today) !== null,
      )
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .map((txn) => ({ id: txn.id, date: txn.date }))
  })

  // Fase 2: vínculo e promoção em lotes, cada um na sua transação.
  let linked = 0
  let promotedToPending = 0
  let promotedToCleared = 0
  for (let start = 0; start < pending.length; start += SYNC_BATCH_SIZE) {
    const batch = pending.slice(start, start + SYNC_BATCH_SIZE)
    const done = await syncBatch(deps, ctx, card, today, batch)
    linked += done.linked
    promotedToPending += done.toPending
    promotedToCleared += done.toCleared
  }

  // Fase 3: recalcula o cache das faturas a partir do ledger.
  return deps.ledger.runInTransaction(ctx, async (uow) => {
    const locked = await lockCardStatements(deps, uow, ctx, card)
    const txns = await listAllTransactions(uow, { accountId: card.id })
    const view = new Map(txns.map((txn) => [txn.id, txn]))
    const totals = await refreshAllStatements(deps, uow, ctx, locked, view)

    return {
      accountId: card.id,
      linked,
      promotedToPending,
      promotedToCleared,
      statementsUpdated: totals.updatedIds.size,
      statements: totals.statements,
    }
  })
}

/** Trava (ordenado por id) todas as faturas do cartão, antes de qualquer escrita no ledger. */
async function lockCardStatements(
  deps: CardsDeps,
  uow: LedgerUnitOfWork,
  ctx: CardsContext,
  card: ConfiguredCard,
): Promise<StatementRow[]> {
  const existing = await deps.repo.listStatements(ctx.userId, card.id, uow.tx)
  return deps.repo.lockStatements(
    ctx.userId,
    existing.map((row) => row.id),
    uow.tx,
  )
}

/** Vincula e promove os lançamentos de um lote (em ordem de data), relidos depois do lock. */
function syncBatch(
  deps: CardsDeps,
  ctx: CardsContext,
  card: ConfiguredCard,
  today: Date,
  batch: ReadonlyArray<{ id: string; date: Date }>,
): Promise<{ linked: number; toPending: number; toCleared: number }> {
  const ids = new Set(batch.map((item) => item.id))
  return deps.ledger.runInTransaction(ctx, async (uow) => {
    const locked = await lockCardStatements(deps, uow, ctx, card)
    const byId = new Map(locked.map((row) => [row.id, row]))
    const byKey = new Map(locked.map((row) => [row.statementKey, row]))
    const txns = await listAllTransactions(uow, {
      accountId: card.id,
      from: batch[0]!.date,
      to: batch[batch.length - 1]!.date,
    })

    let linked = 0
    const view = new Map<string, LedgerTxn>()
    for (const txn of txns) {
      if (!ids.has(txn.id)) continue
      let current = txn
      if (needsLinking(txn)) {
        const statement = byKey.get(cycleFor(card, txn.date).statementKey)
        if (statement) {
          const result = await uow.setTransactionLinks(
            txn.id,
            { statementId: statement.id, statementKey: statement.statementKey },
            { actor: 'SYSTEM' },
          )
          if (result.statementId === statement.id) {
            linked += 1
            current = { ...txn, statementId: statement.id, statementKey: statement.statementKey }
          }
        }
      }
      view.set(txn.id, current)
    }

    const promoted = await promoteStatuses(uow, view, byId, today)
    return { linked, ...promoted }
  })
}

function needsLinking(txn: LedgerTxn): boolean {
  return txn.statementId === null && LINKABLE_KINDS.includes(txn.kind)
}
