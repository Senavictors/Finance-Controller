import { describe, expect, it, vi } from 'vitest'

import type { BatchTransaction, UndoImportDeps, UndoableBatch } from './ports'
import { undoImportBatch } from './undo-batch'

const createdAt = new Date('2030-01-20T10:00:00.000Z')

const txn = (id: string, over: Partial<BatchTransaction> = {}): BatchTransaction => ({
  id,
  date: new Date('2030-01-15T12:00:00.000Z'),
  amount: -1250,
  description: 'Compra sintética',
  status: 'CLEARED',
  source: 'IMPORT',
  createdAt,
  userLocked: {},
  transferId: null,
  seriesId: null,
  occurrenceKey: null,
  hasDependents: false,
  ...over,
})

function setup(rows: BatchTransaction[], over: Partial<UndoableBatch> = {}) {
  const batch: UndoableBatch = { id: 'b1', status: 'PROCESSED', createdAt, mergeLog: [], ...over }
  const stored = new Map(rows.map((row) => [row.id, row]))
  const uow = {
    findTransaction: async (id: string) => stored.get(id) ?? null,
    deleteTransaction: vi.fn(async (id: string) => void stored.delete(id)),
  }
  const deps = {
    ledger: {
      runInTransaction: async (_ctx: unknown, fn: (inner: typeof uow) => unknown) => fn(uow),
    },
    history: {
      listRecent: async () => [],
      findBatch: async (userId: string, id: string) =>
        userId === 'u1' && id === 'b1' ? batch : null,
      listTransactions: async () => [...stored.values()],
      markUndone: async () => void (batch.status = 'UNDONE'),
    },
  } as unknown as UndoImportDeps
  return { deps, batch, stored, uow }
}

const rows = () => [
  txn('livre'),
  txn('editado', { userLocked: { categoryId: true } }),
  txn('conciliado', { status: 'RECONCILED' }),
  txn('previsto-manual', { source: 'MANUAL' }),
  txn('previsto-antigo', { createdAt: new Date('2030-01-01T10:00:00.000Z') }),
  txn('no-log'),
  txn('par', { transferId: 'p1' }),
  txn('estornado', { hasDependents: true }),
]
const merged = {
  mergeLog: [{ type: 'PLANNED_ABSORBED' as const, transactionId: 'no-log', removedId: 'x' }],
}

describe('undoImportBatch', () => {
  it('a prévia não apaga nada e explica o que fica', async () => {
    const { deps, batch, uow } = setup(rows(), merged)
    const result = await undoImportBatch(deps, 'u1', { batchId: 'b1', dryRun: true })

    expect(result.removed.map((item) => item.transactionId)).toEqual(['livre'])
    expect(Object.fromEntries(result.kept.map((k) => [k.transactionId, k.reason]))).toEqual({
      editado: 'EDITED',
      conciliado: 'RECONCILED',
      'previsto-manual': 'ABSORBED',
      'previsto-antigo': 'ABSORBED',
      'no-log': 'ABSORBED',
      par: 'PAIRED',
      estornado: 'HAS_DEPENDENTS',
    })
    expect(uow.deleteTransaction).not.toHaveBeenCalled()
    expect(batch.status).toBe('PROCESSED')
  })

  it('apaga só o intocado e é idempotente', async () => {
    const { deps, stored, uow } = setup(rows(), merged)
    const first = await undoImportBatch(deps, 'u1', { batchId: 'b1' })
    expect(first).toMatchObject({ status: 'UNDONE', alreadyUndone: false })
    expect(stored.has('livre')).toBe(false)
    expect(stored.size).toBe(7)

    const again = await undoImportBatch(deps, 'u1', { batchId: 'b1' })
    expect(again).toMatchObject({ alreadyUndone: true, removed: [] })
    expect(uow.deleteTransaction).toHaveBeenCalledTimes(1)
  })

  it('falha ao apagar mantém o lote para nova tentativa', async () => {
    const { deps, batch, uow } = setup([txn('livre')])
    uow.deleteTransaction.mockRejectedValueOnce(new Error('x'))
    const result = await undoImportBatch(deps, 'u1', { batchId: 'b1' })
    expect(result.kept[0]?.reason).toBe('DELETE_FAILED')
    expect(batch.status).toBe('PROCESSED')
  })

  it('não alcança lote de outro usuário nem lote pendente', async () => {
    await expect(undoImportBatch(setup([]).deps, 'u2', { batchId: 'b1' })).rejects.toMatchObject({
      code: 'IMPORT_BATCH_NOT_FOUND',
    })
    await expect(
      undoImportBatch(setup([], { status: 'PENDING' }).deps, 'u1', { batchId: 'b1' }),
    ).rejects.toMatchObject({ code: 'IMPORT_NOT_UNDOABLE' })
  })
})
