import { transportTreeIds } from '../domain/categories'
import { TransportError } from '../domain/errors'
import { purposeOf, withPurpose, type Purpose } from '../domain/purpose'
import type { MarkPurposeDeps } from './ports'

export const MAX_MARK_ITEMS = 100

export interface MarkPurposeInput {
  items: ReadonlyArray<{ id: string; purpose: Purpose | null }>
}

export interface MarkPurposeResult {
  /** Só os regravados, em ordem de id; `previous` serve para desfazer. */
  changed: Array<{ id: string; previous: Purpose | null }>
}

const invalid = (message: string) => new TransportError('TRANSPORT_INVALID_INPUT', message)

function assertItems(items: MarkPurposeInput['items']): void {
  if (items.length < 1 || items.length > MAX_MARK_ITEMS) {
    throw invalid(`Marque de 1 a ${MAX_MARK_ITEMS} gastos por vez.`)
  }
  if (items.some(({ id }) => !id)) throw invalid('Há um gasto sem identificador.')
  if (new Set(items.map(({ id }) => id)).size !== items.length) {
    throw invalid('Há um gasto repetido na lista.')
  }
  if (items.some(({ purpose }) => !['WORK', 'PERSONAL', null].includes(purpose))) {
    throw invalid('Finalidade inválida: use trabalho, pessoal ou nenhuma.')
  }
}

type LedgerUow = Parameters<Parameters<MarkPurposeDeps['ledger']['runInTransaction']>[1]>[0]
type LedgerTxn = NonNullable<Awaited<ReturnType<LedgerUow['findTransaction']>>>

/**
 * De transporte é o lançamento na árvore `transporte` ou a devolução ligada a um gasto dela: a
 * devolução pode estar sem categoria (ou em outra) e ainda assim aparecer na lista.
 */
async function isTransport(uow: LedgerUow, txn: LedgerTxn, categoryIds: ReadonlySet<string>) {
  const inTree = ({ categoryId }: LedgerTxn) => categoryId !== null && categoryIds.has(categoryId)
  if (inTree(txn)) return true

  const parts = await uow.listRefundAllocations({ refundIds: [txn.id] })
  // Quem tem partes vale só por elas, mesmo que o `refundOfId` tenha ficado preenchido.
  const expenseIds = parts.length
    ? parts.map((part) => part.expenseId)
    : txn.refundOfId
      ? [txn.refundOfId]
      : []
  for (const expenseId of expenseIds) {
    const expense = await uow.findTransaction(expenseId)
    if (expense && inTree(expense)) return true
  }
  return false
}

/**
 * Grava a finalidade nas tags (RN-01), tudo ou nada, numa só transação do ledger. Só as tags
 * mudam: saldo, fatura, categoria e situação ficam como estão. Quem já está na finalidade pedida
 * não é regravado.
 */
export async function markTransportPurpose(
  userId: string,
  input: MarkPurposeInput,
  deps: MarkPurposeDeps,
): Promise<MarkPurposeResult> {
  assertItems(input.items)
  const categoryIds = transportTreeIds(await deps.categories.listCategories(userId))
  const items = [...input.items].sort((a, b) => (a.id < b.id ? -1 : 1))

  return deps.ledger.runInTransaction({ userId }, async (uow) => {
    // Dentro da `fn`: o retry de deadlock recomeça a lista.
    const changed: MarkPurposeResult['changed'] = []
    for (const { id, purpose } of items) {
      const txn = await uow.findTransaction(id)
      if (!txn) {
        throw new TransportError('TRANSPORT_TXN_NOT_FOUND', 'Gasto não encontrado.', { id })
      }
      if (!(await isTransport(uow, txn, categoryIds))) {
        throw new TransportError('TRANSPORT_NOT_TRANSPORT', 'Este gasto não é de transporte.', {
          id,
        })
      }
      const previous = purposeOf(txn.tags)
      if (previous === purpose) continue
      await uow.updateTransaction(id, { tags: withPurpose(txn.tags, purpose) })
      changed.push({ id, previous })
    }
    return { changed }
  })
}
