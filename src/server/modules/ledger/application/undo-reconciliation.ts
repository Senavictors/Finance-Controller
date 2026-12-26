/**
 * Desfaz a última conferência ativa da conta numa única transação: destrava o que ela travou,
 * apaga o ajuste que ela criou (pelo próprio ledger) e a marca `UNDONE`. Repetir o pedido sobre
 * uma conferência já desfeita não grava nada.
 */
import { dateKey, reconciliationKey } from '../domain/reconciliation'
import { zeroBuckets } from '../domain/rules'
import { LedgerError } from '../domain/types'
import type { LedgerContext } from './ports'
import type { ReconciliationDeps, ReconciliationRecord } from './reconciliation-ports'
import { loadAccount } from './shared'
import { runInTransactionWithTx } from './unit-of-work'

export interface UndoReconciliationInput {
  accountId: string
  /** Informe um dos dois: é o que torna a repetição segura. */
  reconciliationId?: string
  asOfDate?: Date
}

export interface UndoReconciliationResult {
  reconciliationId: string
  asOfDate: Date
  /** `true`: já estava desfeita, nada foi gravado. */
  alreadyUndone: boolean
  unlockedCount: number
  removedAdjustment: { transactionId: string; amount: number } | null
}

function pick(
  history: ReconciliationRecord[],
  input: UndoReconciliationInput,
): ReconciliationRecord {
  const matches = history.filter((row) =>
    input.reconciliationId
      ? row.id === input.reconciliationId
      : input.asOfDate !== undefined && dateKey(row.asOfDate) === dateKey(input.asOfDate),
  )
  const target = matches.find((row) => row.status !== 'UNDONE') ?? matches[0]
  if (!target) throw new LedgerError('RECON_NOT_FOUND', 'Conferência não encontrada.')
  const latest = history.find((row) => row.status !== 'UNDONE')
  if (target.status !== 'UNDONE' && latest?.id !== target.id) {
    const [year, month, day] = dateKey(latest!.asOfDate).split('-')
    throw new LedgerError(
      'RECON_NOT_LATEST',
      `Só a última conferência pode ser desfeita: desfaça antes a de ${day}/${month}/${year}.`,
    )
  }
  return target
}

export async function undoReconciliation(
  deps: ReconciliationDeps,
  ctx: LedgerContext,
  input: UndoReconciliationInput,
): Promise<UndoReconciliationResult> {
  return runInTransactionWithTx(
    deps,
    ctx,
    async (uow, tx) => {
      await loadAccount(tx, ctx.userId, input.accountId)
      const read = () => deps.reconciliations.listByAccount(ctx.userId, input.accountId, uow.tx)
      const found = pick(await read(), input)
      await uow.lockOccurrenceKeys([reconciliationKey(input.accountId, found.asOfDate)])
      const adjustmentId = found.adjustmentTransactionId
      const ids = [...new Set([...found.reconciledIds, ...(adjustmentId ? [adjustmentId] : [])])]
      const locked = await tx.lockTxns(ctx.userId, ids)
      await tx.incrementBalance(ctx.userId, input.accountId, zeroBuckets())

      // Relido sob os locks: outra conferência pode ter entrado no meio.
      const target = pick(await read(), input)
      if (target.id !== found.id) {
        throw new LedgerError('RECON_NOT_LATEST', 'A conferência mudou. Tente de novo.')
      }
      const result = {
        reconciliationId: target.id,
        asOfDate: target.asOfDate,
        alreadyUndone: target.status === 'UNDONE',
        unlockedCount: 0,
        removedAdjustment: null as UndoReconciliationResult['removedAdjustment'],
      }
      if (result.alreadyUndone) return result

      const unlockedCount = await tx.switchReconciled(ctx.userId, ids, 'RECONCILED')
      const adjustment = locked.find((txn) => txn.id === adjustmentId)
      if (adjustment) {
        await uow.deleteTransaction(adjustment.id)
        result.removedAdjustment = { transactionId: adjustment.id, amount: adjustment.amount }
      }
      // O vínculo é único no banco: a linha desfeita não pode continuar apontando.
      await deps.reconciliations.update(
        ctx.userId,
        target.id,
        {
          status: 'UNDONE',
          adjustmentTransactionId: null,
          reconciledIds: [],
          reconciledCount: 0,
        },
        uow.tx,
      )
      return { ...result, unlockedCount }
    },
    { timeoutMs: 60_000, periodExempt: true },
  )
}
