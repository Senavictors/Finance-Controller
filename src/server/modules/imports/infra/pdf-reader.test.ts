import { describe, expect, it } from 'vitest'

import { readFixture } from '../../../../../tests/helpers/fixtures'
import { makePdf } from '../../../../../tests/helpers/make-pdf'
import { importFile } from '../application/import-file'
import type { FileImportDeps } from '../application/ports'
import { FileImportError } from '../domain/file/types'
import { pdfReader } from './pdf-reader'

type Created = Parameters<FileImportDeps['ledger']['createTransaction']>[1]

const linesOf = (fixture: string) => readFixture(fixture).trim().split(/\r?\n/)

function setup() {
  const created: Created[] = []
  const deps: FileImportDeps = {
    createRefund: (userId, input) => deps.ledger.createTransaction({ userId }, input),
    pdf: pdfReader,
    ledger: {
      async createTransaction(_ctx, input) {
        created.push(input)
        return {} as never
      },
    },
    accounts: {
      list: async () => [
        { id: 'card1', name: 'Cartão Teste', isArchived: false, type: 'CREDIT_CARD' },
        { id: 'acc1', name: 'Conta Teste', isArchived: false, type: 'CHECKING' },
      ],
      create: async () => {
        throw new Error('não cria conta')
      },
    },
    categories: {
      list: async () => [],
      create: async () => {
        throw new Error('não cria categoria')
      },
    },
    batches: {
      findByFingerprint: async () => null,
      create: async () => ({ id: 'batch-1', status: 'PENDING', newCount: 0, duplicateCount: 0 }),
      finish: async () => {},
      listEntries: async () => [],
      existingHashes: async (_userId, hashes) =>
        new Set(hashes.filter((hash) => created.some((txn) => txn.importHash === hash))),
      listRecent: async () => [],
    },
  }
  return { deps, created }
}

const ctx = { userId: 'user-1' }

describe('pdfReader + importFile (CA-09)', () => {
  it('fatura sintética em PDF entra na conta do cartão e reenviar não duplica', async () => {
    const bytes = await makePdf(linesOf('pdf/sintetico-nubank-fatura.txt'))
    const { deps, created } = setup()

    const preview = await importFile(deps, ctx, { bytes, accountId: 'card1', dryRun: true })
    expect(preview.kind).toBe('PDF_NUBANK_FATURA')
    expect(preview.counts.new).toBeGreaterThan(0)
    expect(preview.statement?.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(created).toHaveLength(0)

    const first = await importFile(deps, ctx, { bytes, accountId: 'card1' })
    expect(first.counts.new).toBe(preview.counts.new)
    expect(first.counts.ignored).toBeGreaterThan(0) // o pagamento da fatura fica de fora
    expect(created).toHaveLength(first.counts.new)
    expect(created.every((txn) => txn.accountId === 'card1' && txn.kind !== 'INCOME')).toBe(true)

    const again = await importFile(deps, ctx, { bytes, accountId: 'card1' })
    expect(again.counts).toMatchObject({ new: 0, duplicate: first.counts.new })
    expect(created).toHaveLength(first.counts.new)
  })

  it('fatura em conta comum é recusada; o tipo escolhido à mão pula a detecção', async () => {
    const bytes = await makePdf(linesOf('pdf/sintetico-nubank-fatura.txt'))
    const { deps } = setup()
    await expect(importFile(deps, ctx, { bytes, accountId: 'acc1' })).rejects.toMatchObject({
      code: 'ACCOUNT_KIND_MISMATCH',
    })
    const forced = await importFile(deps, ctx, {
      bytes,
      accountId: 'card1',
      kind: 'PDF_NUBANK_FATURA',
      dryRun: true,
    })
    expect(forced.kind).toBe('PDF_NUBANK_FATURA')
  })

  it('PDF que não é extrato nem fatura conhecida devolve erro em português sugerindo OFX ou CSV', async () => {
    const bytes = await makePdf(['Lista de compras', 'arroz', 'feijao', 'cafe'])
    const { deps } = setup()
    const error = await importFile(deps, ctx, { bytes, accountId: 'acc1' }).catch(
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(FileImportError)
    expect((error as FileImportError).code).toBe('PDF_LAYOUT_UNRECOGNIZED')
    expect((error as FileImportError).message).toMatch(/OFX/)
    expect((error as FileImportError).message).toMatch(/CSV/)
  })
})
