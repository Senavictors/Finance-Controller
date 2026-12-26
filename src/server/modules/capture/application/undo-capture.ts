/**
 * Desfaz uma captura recém-criada (FC2-F2-03). O token é o próprio `clientRequestId`, sempre
 * consultado com o `userId`. Recusa depois de 10 minutos, após conciliação ou edição manual
 * (`userLocked`); fatura paga é recusada pelo módulo de cartões. A conferência e a exclusão são
 * transações separadas.
 */
import { asPeriodRoutine, requestAlias, type LedgerTxn } from '@/server/modules/ledger'
import { CaptureError } from '../domain/errors'
import { transferLegs } from './create-from-draft'
import type { CaptureDeps } from './ports'
import { captureKey, findCaptured, logFailure } from './shared'

export const UNDO_WINDOW_MS = 10 * 60 * 1000

export interface UndoCaptureResult {
  transactionIds: string[]
}

export async function undoCapture(
  deps: CaptureDeps,
  userId: string,
  undoToken: string,
): Promise<UndoCaptureResult> {
  // Desfazer não é recusado em período conferido, só informado (FC2-EX-19).
  return asPeriodRoutine(() => undo(deps, userId, undoToken))
}

async function undo(
  deps: CaptureDeps,
  userId: string,
  undoToken: string,
): Promise<UndoCaptureResult> {
  const first = await findCaptured(deps, userId, undoToken)
  if (!first) {
    throw new CaptureError('CAPTURE_NOT_FOUND', 'Lançamento da captura não encontrado.')
  }
  const absorbed = first.importHash === requestAlias(captureKey(undoToken))
  // Absorvido por um previsto: a linha é antiga; o instante da captura é o da absorção.
  const capturedAt = absorbed ? first.updatedAt : first.createdAt
  if (deps.clock().getTime() - capturedAt.getTime() > UNDO_WINDOW_MS) {
    throw new CaptureError(
      'CAPTURE_UNDO_EXPIRED',
      'O prazo para desfazer acabou. Exclua o lançamento pela tela Lançamentos.',
    )
  }

  const ctx = { userId }
  const purchase = first.transferId
    ? null
    : await deps.purchases.findByTransaction(userId, first.id)
  if (absorbed) {
    return undoAbsorbed(deps, userId, first, purchase?.purchaseId ?? null)
  }
  let txns: LedgerTxn[] = [first]
  if (first.transferId) txns = await transferLegs(deps, userId, first)
  else if (purchase) {
    txns = await Promise.all(
      purchase.transactionIds.map((id) => deps.ledger.getTransaction(ctx, id)),
    )
  }

  const changed = txns.some(
    (txn) => txn.status === 'RECONCILED' || Object.values(txn.userLocked).some(Boolean),
  )
  if (changed) {
    throw new CaptureError(
      'CAPTURE_UNDO_NOT_ALLOWED',
      'O lançamento já foi editado ou conciliado e não pode ser desfeito.',
    )
  }

  const deletedIds = purchase
    ? (await deps.cards.deleteCardPurchase(ctx, purchase.purchaseId)).deletedTransactionIds
    : (await deps.ledger.deleteTransaction(ctx, first.id)).deletedIds

  if (first.merchantId) {
    try {
      await deps.merchants.refresh(userId, first.merchantId)
    } catch (error) {
      logFailure('atualização do estabelecimento', error)
    }
  }
  return { transactionIds: deletedIds }
}

/**
 * A captura confirmou um previsto: apaga o efetivado e devolve o previsto na mesma transação,
 * com a mesma chave de ocorrência. Valor, data (a da chave) e descrição saem do confirmado.
 * Compra no cartão que assumiu a ocorrência é apagada antes, pelo módulo de cartões.
 */
async function undoAbsorbed(
  deps: CaptureDeps,
  userId: string,
  txn: LedgerTxn,
  purchaseId: string | null,
): Promise<UndoCaptureResult> {
  if (txn.status === 'RECONCILED' || txn.transferId !== null) {
    throw new CaptureError(
      'CAPTURE_UNDO_NOT_ALLOWED',
      'O lançamento confirmou um previsto e não pode ser desfeito por aqui.',
    )
  }
  const planned = /\d{4}-\d{2}-\d{2}$/.exec(txn.occurrenceKey ?? '')?.[0]
  if (purchaseId) await deps.cards.deleteCardPurchase({ userId }, purchaseId)
  await deps.ledger.runInTransaction({ userId }, async (uow) => {
    if (!purchaseId) await uow.deleteTransaction(txn.id)
    await uow.createTransaction({
      accountId: txn.accountId,
      kind: txn.kind,
      amount: Math.abs(txn.amount),
      date: planned ? new Date(`${planned}T12:00:00.000Z`) : txn.date,
      description: txn.description,
      categoryId: txn.categoryId,
      merchantId: txn.merchantId,
      status: 'PLANNED',
      source: 'RECURRING',
      review: 'REVIEWED',
      seriesId: txn.seriesId,
      occurrenceKey: txn.occurrenceKey,
    })
  })
  return { transactionIds: [txn.id] }
}
