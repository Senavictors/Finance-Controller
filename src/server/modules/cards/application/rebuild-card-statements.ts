import type { LedgerTxn, LedgerUnitOfWork } from '@/server/modules/ledger'
import { addDays, monthIndexOfKey, utcNoon } from '../domain/calendar'
import { CardsError } from '../domain/errors'
import { firstFreePeriodStart } from '../domain/period-start'
import { refundStatementKey } from '../domain/refund'
import { computeStatementTotals } from '../domain/statement-totals'
import { REFUND_TAG } from '@/server/modules/imports/domain/entries'
import type { CardsContext, CardsDeps, StatementCycleUpdate, StatementRow } from './ports'
import {
  cycleFor,
  cycleForKey,
  draftStatement,
  ensureStatementsInOrder,
  hasCharges,
  listAllTransactions,
  loadCard,
  lockExistingStatements,
  todayOf,
  type ConfiguredCard,
  type StatementSummary,
} from './shared'
import { LINKABLE_KINDS, promoteStatuses, refreshAllStatements } from './statement-maintenance'

/**
 * O recálculo precisa ser atômico e faz várias idas ao banco por lançamento movido; com o
 * histórico inteiro importado não cabe nos 15 s padrão do ledger.
 */
export const REBUILD_TIMEOUT_MS = 120_000

export interface RebuildCardStatementsInput {
  accountId: string
}

export interface RebuildCardStatementsResult {
  /** Lançamentos que mudaram de fatura (inclui os que ainda não tinham uma). */
  moved: number
  /** Lançamentos mantidos onde estavam: destino já pago ou estorno que não volta ao ciclo dele. */
  skipped: number
  /** Faturas que sobraram e tiveram datas ou totais/status regravados (inclui as criadas). */
  statementsUpdated: number
  /** Faturas que já existiam e foram apagadas por terem ficado sem lançamento. */
  statementsRemoved: number
  statements: StatementSummary[]
}

/**
 * Reaplica o ciclo ATUAL do cartão (dias de fechamento e vencimento) às faturas sem pagamento
 * (FC2-F1-11). Ação explícita: o `syncCardStatuses` continua sem reatribuir lançamento.
 *
 * - Fatura com pagamento é congelada: datas e itens não mudam.
 * - `userLocked.statement` vence (ADR-024).
 * - Só mexe em vínculo de fatura, status por data e cache das faturas: valor, data e saldo não.
 * - Idempotente; uma única transação do ledger.
 *
 * Ordem de locks: cria as faturas de destino que faltam e trava TODAS por id antes de qualquer
 * escrita no ledger. Como `(conta, periodStart)` é único e os ciclos novos podem repetir o
 * início de ciclos antigos, as faturas criadas nascem com um início provisório e as que mudam de
 * datas passam por ele antes de receber o definitivo.
 */
export async function rebuildCardStatements(
  deps: CardsDeps,
  ctx: CardsContext,
  input: RebuildCardStatementsInput,
): Promise<RebuildCardStatementsResult> {
  const today = todayOf(deps)
  // ids gerados fora da transação: a repetição por deadlock reproduz as mesmas chaves.
  const ids = new Map<string, string>()
  const idFor = (key: string) => {
    const id = ids.get(key) ?? deps.uuid()
    ids.set(key, id)
    return id
  }

  const work = async (uow: LedgerUnitOfWork): Promise<RebuildCardStatementsResult> => {
    const card = await loadCard(deps, ctx, input.accountId, uow.tx)
    const ensure = (keys: string[]) =>
      ensureStatementsInOrder(
        deps,
        uow,
        ctx,
        keys.map((key) => ({
          ...draftStatement(ctx, card, cycleForKey(card, key), idFor(key)),
          periodStart: parkingDate(key),
        })),
      )

    const initial = await deps.repo.listStatements(ctx.userId, card.id, uow.tx)
    const initialIds = new Set(initial.map((row) => row.id))
    const initialKeys = new Set(initial.map((row) => row.statementKey))
    const preview = await listAllTransactions(uow, { accountId: card.id })
    // O estorno desviado pode precisar da fatura aberta atual: ela já entra no lock.
    const currentKey = cycleFor(card, today).statementKey
    const wanted = preview
      .filter(isReassignable)
      .map((txn) => cycleFor(card, txn.date).statementKey)
    if (preview.some(isImportedRefund)) wanted.push(currentKey)
    const created = await ensure(wanted.filter((key) => !initialKeys.has(key)))
    const locked = await lockExistingStatements(deps, uow, ctx, [
      ...initialIds,
      ...[...created.values()].map((row) => row.id),
    ])

    // daqui em diante tudo é lido depois do lock
    const txns = await listAllTransactions(uow, { accountId: card.id })
    const view = new Map<string, LedgerTxn>(txns.map((txn) => [txn.id, txn]))
    const frozen = new Set(
      [...locked.values()]
        .filter(
          (row) => computeStatementTotals(txns.filter((t) => t.statementId === row.id)).paid > 0,
        )
        .map((row) => row.id),
    )
    const byKey = new Map([...locked.values()].map((row) => [row.statementKey, row]))

    let moved = 0
    let skipped = 0
    const closed = (key: string) => cycleForKey(card, key).closingDate < today
    const charged = (key: string, statementId: string | undefined) =>
      hasCharges(card, [...view.values()], key, statementId)

    /**
     * Fatura de destino do estorno importado (`refundStatementKey`). Desviado, fica onde está
     * (null) se essa fatura não é futura e está aberta ou tem cobrança; senão vai para a corrente.
     */
    const refundKey = (txn: LedgerTxn): string | null => {
      const ownKey = cycleFor(card, txn.date).statementKey
      const target = byKey.get(ownKey)
      const key = refundStatementKey({
        ownKey,
        currentKey,
        futureDate: txn.date > today,
        ownUnavailable:
          (target !== undefined && frozen.has(target.id)) ||
          (closed(ownKey) && !charged(ownKey, target?.id)),
      })
      if (key === ownKey) return key
      const held = txn.statementId ? locked.get(txn.statementId) : undefined
      const keeps =
        held !== undefined &&
        held.statementKey <= currentKey &&
        (!closed(held.statementKey) || charged(held.statementKey, held.id))
      return keeps ? null : key
    }

    // Estornos por último: o destino deles depende de onde as cobranças ficaram.
    const ordered = [
      ...txns.filter((txn) => !isImportedRefund(txn)),
      ...txns.filter(isImportedRefund),
    ]
    for (const txn of ordered) {
      if (!isReassignable(txn)) continue
      if (txn.statementId && frozen.has(txn.statementId)) continue
      const key = isImportedRefund(txn) ? refundKey(txn) : cycleFor(card, txn.date).statementKey
      if (key === null) {
        skipped += 1
        continue
      }
      let target = byKey.get(key)
      if (target && target.id === txn.statementId) continue
      if (!target) {
        // só com escrita concorrente entre a prévia e o lock
        const extra = (await ensure([key])).get(key)!
        target = (await lockExistingStatements(deps, uow, ctx, [extra.id])).get(extra.id)!
        locked.set(target.id, target)
        byKey.set(key, target)
      }
      // O estorno importado entra na fatura corrente mesmo com pagamento, como na importação.
      if (frozen.has(target.id) && !(isImportedRefund(txn) && key === currentKey)) {
        skipped += 1
        continue
      }
      const result = await uow.setTransactionLinks(
        txn.id,
        { statementId: target.id, statementKey: target.statementKey },
        { actor: 'SYSTEM' },
      )
      if (result.statementId !== target.id) continue
      view.set(txn.id, { ...txn, statementId: target.id, statementKey: target.statementKey })
      moved += 1
    }

    // faturas recicláveis sem nenhum lançamento saem
    const used = new Set([...view.values()].map((txn) => txn.statementId))
    const empty = [...locked.keys()].filter((id) => !frozen.has(id) && !used.has(id))
    const deleted = await deps.repo.deleteStatements(ctx.userId, empty, uow.tx)
    // Sobrar fatura aqui deixaria uma linha com datas antigas ou provisórias: desfaz tudo.
    if (deleted !== empty.length) {
      throw new CardsError(
        'CONCURRENT_UPDATE',
        'As faturas do cartão mudaram durante o recálculo. Tente novamente.',
      )
    }
    const statementsRemoved = empty.filter((id) => initialIds.has(id)).length
    for (const id of empty) locked.delete(id)

    const redated = await redateStatements(deps, uow, ctx, card, locked, frozen)
    const survivors = new Map([...locked.values(), ...redated].map((row) => [row.id, row]))

    await promoteStatuses(uow, view, survivors, today)
    const totals = await refreshAllStatements(deps, uow, ctx, [...survivors.values()], view)
    const updatedIds = new Set([...redated.map((row) => row.id), ...totals.updatedIds])

    return {
      moved,
      skipped,
      statementsUpdated: updatedIds.size,
      statementsRemoved,
      statements: totals.statements,
    }
  }
  return deps.ledger.runInTransaction(ctx, work, { timeoutMs: REBUILD_TIMEOUT_MS })
}

function isImportedRefund(txn: LedgerTxn): boolean {
  return txn.kind === 'ADJUSTMENT' && txn.tags.includes(REFUND_TAG)
}

/** Lançamento que o recálculo pode colocar em outra fatura. */
function isReassignable(txn: LedgerTxn): boolean {
  if (txn.userLocked.statement === true) return false
  if (LINKABLE_KINDS.includes(txn.kind)) return true
  return txn.kind === 'ADJUSTMENT' && txn.statementId !== null
}

/** Início de ciclo provisório, único por `statementKey` e anterior a qualquer fatura real. */
function parkingDate(statementKey: string): Date {
  return addDays(utcNoon(1000, 0, 1), monthIndexOfKey(statementKey))
}

/** Grava as datas do ciclo atual nas faturas não congeladas que estejam diferentes. */
async function redateStatements(
  deps: CardsDeps,
  uow: LedgerUnitOfWork,
  ctx: CardsContext,
  card: ConfiguredCard,
  rows: ReadonlyMap<string, StatementRow>,
  frozen: ReadonlySet<string>,
): Promise<StatementRow[]> {
  const taken = new Set(
    [...rows.values()].filter((row) => frozen.has(row.id)).map((row) => row.periodStart.getTime()),
  )
  const changes: Array<{ row: StatementRow; cycle: StatementCycleUpdate }> = []
  const open = [...rows.values()]
    .filter((row) => !frozen.has(row.id))
    .sort((a, b) => (a.statementKey < b.statementKey ? -1 : 1))
  for (const row of open) {
    const { periodStart, periodEnd, closingDate, dueDate } = cycleForKey(card, row.statementKey)
    // Uma fatura paga pode já ocupar o mesmo início (ex.: só o vencimento mudou de mês).
    const start = firstFreePeriodStart(periodStart, taken)
    taken.add(start.getTime())
    const cycle = { periodStart: start, periodEnd, closingDate, dueDate }
    const same = (Object.keys(cycle) as Array<keyof StatementCycleUpdate>).every(
      (field) => cycle[field].getTime() === row[field].getTime(),
    )
    if (!same) changes.push({ row, cycle })
  }

  for (const { row } of changes) {
    await deps.repo.updateStatementCycle(
      ctx.userId,
      row.id,
      { ...row, periodStart: parkingDate(row.statementKey) },
      uow.tx,
    )
  }
  const updated: StatementRow[] = []
  for (const { row, cycle } of changes) {
    updated.push(await deps.repo.updateStatementCycle(ctx.userId, row.id, cycle, uow.tx))
  }
  return updated
}
