/**
 * Histórico e desfazer de lotes (FC2-F4-07). Apaga pelo ledger só o que o lote criou e ninguém
 * mexeu depois; o resto é mantido e explicado.
 */
import {
  asPeriodRoutine,
  isLedgerError,
  type LedgerTxn,
  type LedgerUnitOfWork,
} from '@/server/modules/ledger'

import { ImportError } from '../domain/errors'
import { keepReason, type KeepReason } from '../domain/undo'
import type {
  BatchTransaction,
  ConvertedOriginal,
  ImportBatchSummary,
  MergeLogEntry,
  UndoImportDeps,
  UndoableBatch,
} from './ports'

/** Lote `PENDING` sem gravação há este tempo não está mais em andamento. */
export const STALE_PENDING_MS = 15 * 60_000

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
  /**
   * Lados que a importação tinha convertido em transferência e voltaram a ser o que eram (com id
   * novo); na prévia, os que voltariam, com o id atual da perna.
   */
  restored: UndoItem[]
  status: ImportBatchSummary['status']
}

const KEEP_MESSAGES: Record<KeptItem['reason'], string> = {
  ABSORBED:
    'Confirmou um previsto que já existia: apagar levaria o previsto junto. Ajuste à mão se precisar.',
  RECONCILED: 'Está conciliado: desfaça a conciliação antes.',
  EDITED: 'Foi alterado à mão.',
  PAIRED: 'Virou transferência ou pagamento de fatura.',
  SERIES: 'Pertence a uma ocorrência de recorrência.',
  HAS_DEPENDENTS: 'Tem estorno, reembolso, parcela ou aporte vinculado.',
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

type Pairing = Exclude<MergeLogEntry, { type: 'PLANNED_ABSORBED' }>

/** Por que o par criado pela importação não pode ser desfeito. */
function pairKeepReason(legs: readonly LedgerTxn[]): KeptItem['reason'] | null {
  if (legs.some((leg) => leg.status === 'RECONCILED')) return 'RECONCILED'
  if (legs.some((leg) => Object.values(leg.userLocked).some(Boolean))) return 'EDITED'
  return null
}

const originalItem = (transactionId: string, original: ConvertedOriginal): UndoItem => ({
  transactionId,
  date: original.date.slice(0, 10),
  amountCents: original.amount,
  description: original.description,
})

async function restore(uow: LedgerUnitOfWork, original: ConvertedOriginal) {
  const { amount, date, postedDate, ...rest } = original
  const { transaction } = await uow.createTransaction({
    ...rest,
    amount: Math.abs(amount),
    date: new Date(date),
    postedDate: postedDate ? new Date(postedDate) : null,
  })
  return transaction.id
}

/**
 * Desfaz a transferência ou o pagamento que o lote criou, numa transação: apaga o par e, na
 * transferência, recria o lado que já existia. `null` quando não há mais o que desfazer.
 */
function unpair(
  deps: UndoImportDeps,
  userId: string,
  batchId: string,
  pairing: Pairing,
  dryRun: boolean,
) {
  return deps.ledger.runInTransaction({ userId }, async (uow) => {
    const leg = await uow.findTransaction(pairing.transactionId)
    if (!leg?.transferId) return null
    const legs = await uow.findTransferLegs(leg.transferId)
    const reason = pairKeepReason(legs)
    if (reason) return { reason, also: null, restored: null }
    const original = pairing.type === 'TRANSFER_CONVERTED' ? pairing.original : null
    // O lado que o próprio lote tinha gravado some junto com ele.
    const back = original && original.importBatchId !== batchId ? original : null
    const other = legs.find((item) => item.id !== leg.id)!
    if (dryRun) {
      return { reason: null, also: null, restored: back ? originalItem(other.id, back) : null }
    }
    // Transferência criada pelo lote: apagar uma perna leva a outra.
    const also = pairing.type === 'TRANSFER_CREATED' ? other.id : null
    await uow.deleteTransaction(leg.id)
    const restored = back ? originalItem(await restore(uow, back), back) : null
    return { reason: null, also, restored }
  })
}

async function undoBatch(
  deps: UndoImportDeps,
  userId: string,
  input: { batchId: string; dryRun?: boolean },
): Promise<UndoImportResult> {
  const batch: UndoableBatch | null = await deps.history.findBatch(userId, input.batchId)
  if (!batch) throw new ImportError('IMPORT_BATCH_NOT_FOUND', 'Importação não encontrada.')
  if (batch.status === 'FAILED') {
    throw new ImportError('IMPORT_NOT_UNDOABLE', 'Só dá para desfazer uma importação concluída.')
  }

  const dryRun = input.dryRun ?? false
  const alreadyUndone = batch.status === 'UNDONE'
  const absorbed = new Set(
    batch.mergeLog.flatMap((entry) =>
      entry.type === 'PLANNED_ABSORBED' ? [entry.transactionId] : [],
    ),
  )
  const pairings = new Map<string, Pairing>(
    batch.mergeLog.flatMap((entry) =>
      entry.type === 'PLANNED_ABSORBED' ? [] : [[entry.transactionId, entry] as const],
    ),
  )
  const removed: UndoItem[] = []
  const kept: KeptItem[] = []
  const restored: UndoItem[] = []
  let failed = false
  const gone = new Set<string>()
  const cards = new Set<string>()

  // Estorno antes da compra: apagado, deixa de segurar o original.
  const listed: BatchTransaction[] = await deps.history.listTransactions(userId, batch.id)
  // `PENDING` parado é lote interrompido no meio: desfaz o que consta nele.
  if (batch.status === 'PENDING') {
    const now = (deps.clock?.() ?? new Date()).getTime()
    const last = Math.max(
      (batch.updatedAt ?? batch.createdAt).getTime(),
      ...listed.map((txn) => txn.createdAt.getTime()),
    )
    if (now - last < STALE_PENDING_MS) {
      throw new ImportError(
        'IMPORT_NOT_UNDOABLE',
        'Esta importação ainda pode estar em andamento. Tente de novo em 15 minutos.',
      )
    }
  }
  const ids = new Set(listed.map((txn) => txn.id))
  const refunds = new Set(
    listed.flatMap((txn) => (txn.refundIds ?? []).filter((id) => ids.has(id))),
  )
  const ordered = [...listed].sort((a, b) => Number(refunds.has(b.id)) - Number(refunds.has(a.id)))

  for (const txn of ordered) {
    const item: UndoItem = {
      transactionId: txn.id,
      date: txn.date.toISOString().slice(0, 10),
      amountCents: txn.amount,
      description: txn.description,
    }
    const keep = (reason: KeptItem['reason']) =>
      kept.push({ ...item, reason, message: KEEP_MESSAGES[reason] })

    const pairing = pairings.get(txn.id)
    if (pairing && txn.transferId !== null) {
      if (alreadyUndone) continue
      if (gone.has(txn.id)) {
        removed.push(item)
        continue
      }
      try {
        const done = await unpair(deps, userId, batch.id, pairing, dryRun)
        if (!done) continue
        if (done.reason) {
          keep(done.reason)
          continue
        }
        removed.push(item)
        if (done.also) gone.add(done.also)
        if (done.restored) restored.push(done.restored)
        if (pairing.type === 'CARD_PAYMENT_CREATED') cards.add(pairing.cardAccountId)
      } catch (error) {
        failed = true
        console.error(
          '[imports] desfazer falhou:',
          isLedgerError(error) ? error.code : (error as Error).name,
        )
        keep('DELETE_FAILED')
      }
      continue
    }

    const hasDependents = txn.hasDependents || (txn.refundIds ?? []).some((id) => !gone.has(id))
    const reason = keepReason({ ...txn, hasDependents }, batch.createdAt, absorbed)
    if (reason) {
      keep(reason)
      continue
    }
    // Lote já desfeito não apaga de novo, mesmo que algo tenha voltado a ser apagável.
    if (alreadyUndone) continue
    if (dryRun) {
      removed.push(item)
      gone.add(txn.id)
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
      else {
        removed.push(item)
        gone.add(txn.id)
      }
    } catch (error) {
      failed = true
      console.error(
        '[imports] desfazer falhou:',
        isLedgerError(error) ? error.code : (error as Error).name,
      )
      keep('DELETE_FAILED')
    }
  }

  if (!dryRun && deps.refreshCard) {
    for (const cardAccountId of cards) {
      try {
        await deps.refreshCard(userId, cardAccountId)
      } catch (error) {
        console.error('[imports] fatura não recalculada:', (error as Error).name)
      }
    }
  }

  let status: UndoImportResult['status'] = batch.status
  if (!dryRun && !alreadyUndone && !failed) {
    await deps.history.markUndone(userId, batch.id)
    status = 'UNDONE'
  }
  return { batchId: batch.id, dryRun, alreadyUndone, removed, kept, restored, status }
}
