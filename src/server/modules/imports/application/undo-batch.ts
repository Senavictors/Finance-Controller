/**
 * Histórico e desfazer de lotes (FC2-F4-07). Apaga pelo ledger só o que o lote criou e ninguém
 * mexeu depois; o resto é mantido e explicado.
 */
import { asPeriodRoutine, isLedgerError } from '@/server/modules/ledger'

import { ImportError } from '../domain/errors'
import { keepReason, type KeepReason } from '../domain/undo'
import type { ImportBatchSummary, UndoImportDeps, UndoableBatch } from './ports'

export interface UndoItem {
  transactionId: string
  date: string
  /** Centavos, assinado. */
  amountCents: number
  description: string
}

export interface KeptItem extends UndoItem {
  reason: KeepReason | 'DELETE_FAILED'
  message: string
}

export interface UndoImportResult {
  batchId: string
  dryRun: boolean
  /** O lote já estava desfeito: nada foi apagado agora. */
  alreadyUndone: boolean
  /** Apagados; na prévia, os que seriam. */
  removed: UndoItem[]
  kept: KeptItem[]
  status: ImportBatchSummary['status']
}

const KEEP_MESSAGES: Record<KeptItem['reason'], string> = {
  ABSORBED:
    'Confirmou um previsto que já existia: apagar levaria o previsto junto. Ajuste à mão se precisar.',
  RECONCILED: 'Está conciliado: desfaça a conciliação antes.',
  EDITED: 'Foi alterado à mão.',
  PAIRED: 'Virou transferência ou pagamento de fatura.',
  SERIES: 'Pertence a uma ocorrência de recorrência.',
  HAS_DEPENDENTS: 'Tem estorno, parcela ou aporte vinculado.',
  DELETE_FAILED: 'Não foi possível apagar. Tente de novo.',
}

export function listImportBatches(
  deps: Pick<UndoImportDeps, 'history'>,
  userId: string,
  limit = 10,
): Promise<ImportBatchSummary[]> {
  return deps.history.listRecent(userId, Math.min(Math.max(limit, 1), 50))
}

/**
 * Apaga, um por transação do ledger, reconferindo cada lançamento na hora. Repetir a chamada é
 * seguro. Se alguma exclusão falhar, o lote segue `PROCESSED` para uma nova tentativa.
 */
export async function undoImportBatch(
  deps: UndoImportDeps,
  userId: string,
  input: { batchId: string; dryRun?: boolean },
): Promise<UndoImportResult> {
  // Desfazer não é recusado em período conferido, só informado (FC2-EX-19).
  return asPeriodRoutine(() => undoBatch(deps, userId, input))
}

async function undoBatch(
  deps: UndoImportDeps,
  userId: string,
  input: { batchId: string; dryRun?: boolean },
): Promise<UndoImportResult> {
  const batch: UndoableBatch | null = await deps.history.findBatch(userId, input.batchId)
  if (!batch) throw new ImportError('IMPORT_BATCH_NOT_FOUND', 'Importação não encontrada.')
  if (batch.status !== 'PROCESSED' && batch.status !== 'UNDONE') {
    throw new ImportError('IMPORT_NOT_UNDOABLE', 'Só dá para desfazer uma importação concluída.')
  }

  const dryRun = input.dryRun ?? false
  const alreadyUndone = batch.status === 'UNDONE'
  const absorbed = new Set(batch.mergeLog.map((entry) => entry.transactionId))
  const removed: UndoItem[] = []
  const kept: KeptItem[] = []
  let failed = false

  for (const txn of await deps.history.listTransactions(userId, batch.id)) {
    const item: UndoItem = {
      transactionId: txn.id,
      date: txn.date.toISOString().slice(0, 10),
      amountCents: txn.amount,
      description: txn.description,
    }
    const keep = (reason: KeptItem['reason']) =>
      kept.push({ ...item, reason, message: KEEP_MESSAGES[reason] })

    const reason = keepReason(txn, batch.createdAt, absorbed)
    if (reason) {
      keep(reason)
      continue
    }
    // Lote já desfeito não apaga de novo, mesmo que algo tenha voltado a ser apagável.
    if (alreadyUndone) continue
    if (dryRun) {
      removed.push(item)
      continue
    }
    try {
      const late = await deps.ledger.runInTransaction({ userId }, async (uow) => {
        const current = await uow.findTransaction(txn.id)
        if (!current) return null
        const changed = keepReason({ ...current, hasDependents: false }, batch.createdAt, absorbed)
        if (!changed) await uow.deleteTransaction(current.id)
        return changed
      })
      if (late) keep(late)
      else removed.push(item)
    } catch (error) {
      failed = true
      console.error(
        '[imports] desfazer falhou:',
        isLedgerError(error) ? error.code : (error as Error).name,
      )
      keep('DELETE_FAILED')
    }
  }

  let status: UndoImportResult['status'] = batch.status
  if (!dryRun && !alreadyUndone && !failed) {
    await deps.history.markUndone(userId, batch.id)
    status = 'UNDONE'
  }
  return { batchId: batch.id, dryRun, alreadyUndone, removed, kept, status }
}
