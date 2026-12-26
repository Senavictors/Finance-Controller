import { describe, expect, it, vi } from 'vitest'

import type { AccountView } from '@/server/modules/accounts'
import { createInMemoryIdempotencyRepository, createRunOnce } from '@/server/modules/idempotency'
import { importEntries } from '@/server/modules/imports/application/import-entries'
import { importFile } from '@/server/modules/imports/application/import-file'
import type { FileImportDeps, ImportBatchRecord } from '@/server/modules/imports/application/ports'
import { createLedgerService, createReconciliationService } from '@/server/modules/ledger'
import {
  InMemoryLedgerRepository,
  InMemoryReconciliationRepository,
  USER,
  day,
  expectCacheMatchesLedger,
} from '@/server/modules/ledger/testing'

import { findTool, type ToolDeps } from './registry'

const CONFERRED = '2026-12-20'

function setup() {
  let seq = 0
  const repo = new InMemoryLedgerRepository()
  const reconciliations = new InMemoryReconciliationRepository(repo)
  const ledgerDeps = {
    repo,
    clock: () => new Date('2026-12-26T15:00:00.000Z'),
    uuid: () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
  }
  const ledger = createLedgerService(ledgerDeps)
  const recon = createReconciliationService({ ...ledgerDeps, reconciliations })
  const ctx = { userId: USER }
  const names = { a1: 'sintetico-corrente', a2: 'sintetico-poupanca' }
  for (const [id, name] of Object.entries(names)) {
    repo.addAccount({ id, userId: USER, type: 'CHECKING', name })
  }
  const views = Object.entries(names).map(
    ([id, name]) => ({ id, name, type: 'CHECKING', isArchived: false }) as AccountView,
  )

  const batches = new Map<string, ImportBatchRecord>()
  const importDeps: FileImportDeps = {
    ledger,
    createRefund: (userId, input) => ledger.createTransaction({ userId }, input),
    reconciledUntil: (userId, accountIds) =>
      ledger.getReconciledUntilByAccount({ userId }, accountIds),
    accounts: {
      list: async () => views,
      create: async () => {
        throw new Error('sintetico: não cria conta')
      },
    },
    categories: {
      list: async () => [],
      create: async () => {
        throw new Error('sintetico: não cria categoria')
      },
    },
    batches: {
      findByFingerprint: async (_userId, fingerprint) => batches.get(fingerprint) ?? null,
      async create(_userId, input) {
        const record = {
          id: `batch-${batches.size + 1}`,
          status: 'PENDING' as const,
          newCount: 0,
          duplicateCount: 0,
        }
        batches.set(input.fingerprint, record)
        return record
      },
      finish: async () => {},
      listEntries: async () =>
        [...repo.txns.values()].map((t) => ({ ...t, fromFile: true, seriesId: null })),
      existingHashes: async (_userId, hashes) =>
        new Set(
          [...repo.txns.values()].flatMap((t) =>
            t.importHash && hashes.includes(t.importHash) ? [t.importHash] : [],
          ),
        ),
      listRecent: async () => [],
    },
    pdf: {
      read: async () => {
        throw new Error('sintetico: sem PDF')
      },
    },
  }

  const contas = {
    runOnce: createRunOnce(createInMemoryIdempotencyRepository()),
    listAccounts: async () => ({ accounts: views }),
    listCategories: async () => [],
    createTransaction: async (userId: string, input: never) => ({
      ...(await ledger.createTransaction({ userId }, input)),
      duplicate: false,
    }),
    createTransfer: async (userId: string, input: never) => {
      const { outgoing, incoming } = await ledger.createTransfer({ userId }, input)
      return { outgoingId: outgoing.id, incomingId: incoming.id, duplicate: false }
    },
  }
  const deps = {
    listCategories: async () => [],
    importEntries: (userId: string, input: Parameters<typeof importEntries>[2]) =>
      importEntries(importDeps, { userId }, input),
    updateTxn: async (userId: string, id: string, patch: object) => {
      await ledger.updateTransaction({ userId }, id, patch)
    },
    deleteTxn: async (userId: string, id: string) => {
      await ledger.deleteTransaction({ userId }, id)
    },
    dominios: {
      contas,
      importacao: {
        listAccounts: async () => views,
        importFile: (userId: string, input: Parameters<typeof importFile>[2]) =>
          importFile(importDeps, { userId }, input),
      },
    },
  } as unknown as ToolDeps

  const call = async (name: string, args: object) =>
    (await findTool(name, { writeEnabled: true })!.run(deps, ctx, args)) as Record<string, never>
  const conferir = (date = CONFERRED, bankBalance = 0) =>
    recon.reconcileAccount(ctx, {
      accountId: 'a1',
      asOfDate: day(date),
      bankBalance,
      createAdjustment: true,
    })

  return { repo, ledger, recon, ctx, call, conferir }
}

const expense = (date: string, extra: object = {}) => ({
  date,
  amountCents: 1250,
  kind: 'expense',
  account: 'sintetico-corrente',
  description: 'sintetico-gasto',
  ...extra,
})

const entries = [
  { externalId: 'sintetico-1', date: '2026-12-15', amountCents: 500 },
  { externalId: 'sintetico-2', date: '2026-12-22', amountCents: 700 },
].map((item) => ({
  ...item,
  kind: 'expense',
  account: 'sintetico-corrente',
  description: item.externalId,
}))

const csv = Buffer.from(
  'Data;Descrição;Valor\n15/12/2026;sintetico-um;-5,00\n22/12/2026;sintetico-dois;-7,00\n',
).toString('base64')

describe('trava por período nas tools', () => {
  it('criar_lancamento recusa com a data e a instrução; a liberação grava e informa', async () => {
    const env = setup()
    await env.conferir()
    await expect(env.call('criar_lancamento', expense('2026-12-15'))).rejects.toThrow(
      'A conta "sintetico-corrente" foi conferida até 2026-12-20. Este lançamento muda o saldo já conferido. Confirme com o dono e reenvie com permitirPeriodoConferido=true; depois refaça a conferência com conferir_saldo.',
    )
    await expect(env.call('criar_lancamento', expense(CONFERRED))).rejects.toThrow(CONFERRED)
    expect(await env.call('criar_lancamento', expense('2026-12-21'))).not.toHaveProperty(
      'periodoConferido',
    )
    await env.call('criar_lancamento', expense('2026-12-15', { status: 'PLANNED' }))

    const result = await env.call(
      'criar_lancamento',
      expense('2026-12-15', { permitirPeriodoConferido: true }),
    )
    expect(result.periodoConferido).toEqual({
      aviso: 'O saldo já conferido mudou. Refaça a conferência com conferir_saldo.',
      contas: [{ conta: 'sintetico-corrente', conferidaAte: CONFERRED, diferencaNoSaldo: -12.5 }],
    })
  })

  it('a recusa libera o clientRequestId para o reenvio com a liberação', async () => {
    const env = setup()
    await env.conferir()
    const args = {
      date: '2026-12-15',
      amountCents: 900,
      fromAccount: 'sintetico-poupanca',
      toAccount: 'sintetico-corrente',
      clientRequestId: 'sintetico-req-0001',
    }
    await expect(env.call('criar_transferencia', args)).rejects.toThrow('sintetico-corrente')
    const result = await env.call('criar_transferencia', {
      ...args,
      permitirPeriodoConferido: true,
    })
    expect(result.periodoConferido).toMatchObject({ contas: [{ diferencaNoSaldo: 9 }] })
  })

  it('atualizar e excluir: rótulos passam, data e exclusão pedem a liberação', async () => {
    const env = setup()
    await env.conferir()
    const { id } = await env.call(
      'criar_lancamento',
      expense('2026-12-15', { permitirPeriodoConferido: true }),
    )
    await env.call('atualizar_lancamento', { id, notes: 'sintetico-nota', tags: ['pix'] })
    await expect(env.call('atualizar_lancamento', { id, date: '2026-12-23' })).rejects.toThrow(
      'permitirPeriodoConferido',
    )
    await expect(env.call('excluir_lancamento', { id })).rejects.toThrow(CONFERRED)
    const removed = await env.call('excluir_lancamento', { id, permitirPeriodoConferido: true })
    expect(removed.periodoConferido).toMatchObject({ contas: [{ diferencaNoSaldo: 12.5 }] })
  })

  it('importar_lancamentos lista, grava só o de fora, grava tudo com a liberação', async () => {
    const env = setup()
    await env.conferir()
    const batch = { source: 'sintetico-lote', entries }

    const preview = await env.call('importar_lancamentos', { ...batch, dryRun: true })
    expect(preview).toMatchObject({
      imported: 1,
      skippedByReconciledPeriod: 1,
      reconciledPeriodEntries: [
        {
          externalId: 'sintetico-1',
          date: '2026-12-15',
          amountCents: -500,
          description: 'sintetico-1',
          account: 'sintetico-corrente',
          reconciledUntil: CONFERRED,
        },
      ],
    })
    expect(env.repo.txns.size).toBe(0)

    expect(await env.call('importar_lancamentos', batch)).toMatchObject({
      imported: 1,
      skippedByReconciledPeriod: 1,
      issues: [],
    })
    expect(env.repo.txns.size).toBe(1)

    const released = await env.call('importar_lancamentos', {
      ...batch,
      permitirPeriodoConferido: true,
    })
    expect(released).toMatchObject({ imported: 1, duplicates: 1, skippedByReconciledPeriod: 0 })
    expect(released.periodoConferido).toMatchObject({ contas: [{ diferencaNoSaldo: -5 }] })

    expect(await env.call('importar_lancamentos', batch)).toMatchObject({
      imported: 0,
      duplicates: 2,
      reconciledPeriodEntries: [],
    })
    expectCacheMatchesLedger(env.repo)
  })

  it('importar_arquivo: prévia, gravação parcial, liberação e reenvio', async () => {
    const env = setup()
    await env.conferir()
    const file = { account: 'sintetico-corrente', contentBase64: csv }

    expect(await env.call('importar_arquivo', file)).toMatchObject({
      previa: true,
      novos: 1,
      foraPorPeriodoConferido: 1,
      noPeriodoConferido: [{ data: '2026-12-15', valor: -5, conferidaAte: CONFERRED }],
    })
    expect(await env.call('importar_arquivo', { ...file, dryRun: false })).toMatchObject({
      novos: 1,
      foraPorPeriodoConferido: 1,
      comErro: 0,
    })
    const released = await env.call('importar_arquivo', {
      ...file,
      dryRun: false,
      permitirPeriodoConferido: true,
    })
    expect(released).toMatchObject({ novos: 1, jaExistentes: 1 })
    expect(released.periodoConferido).toMatchObject({ contas: [{ diferencaNoSaldo: -5 }] })
    expect(await env.call('importar_arquivo', { ...file, dryRun: false })).toMatchObject({
      novos: 0,
      jaExistentes: 2,
    })
    expect(env.repo.txns.size).toBe(2)
  })

  it('corrente: efetivar pendente do período pede liberação e informa -10,00 (QA A)', async () => {
    const env = setup()
    const { id } = await env.call(
      'criar_lancamento',
      expense('2026-12-15', { amountCents: 1000, status: 'PENDING' }),
    )
    await env.conferir()
    const clear = { id, status: 'CLEARED' }
    await expect(env.call('atualizar_lancamento', clear)).rejects.toThrow(CONFERRED)
    expect(env.repo.txns.get(id)!.status).toBe('PENDING')
    const result = await env.call('atualizar_lancamento', {
      ...clear,
      permitirPeriodoConferido: true,
    })
    expect(result.periodoConferido).toMatchObject({ contas: [{ diferencaNoSaldo: -10 }] })
  })

  it('corrente: voltar de efetivado a pendente sem liberação é recusado (QA B)', async () => {
    const env = setup()
    await env.conferir()
    const { id } = await env.call(
      'criar_lancamento',
      expense('2026-12-15', { permitirPeriodoConferido: true }),
    )
    await expect(env.call('atualizar_lancamento', { id, status: 'PENDING' })).rejects.toThrow(
      CONFERRED,
    )
    expect(env.repo.txns.get(id)!.status).toBe('CLEARED')
    // Pendente novo não muda o saldo comparável: entra sem liberação.
    const pending = await env.call('criar_lancamento', expense('2026-12-15', { status: 'PENDING' }))
    expect(pending).not.toHaveProperty('periodoConferido')
  })

  describe('duplicado forçável em período conferido (tools)', () => {
    async function existing() {
      const env = setup()
      await env.call('criar_lancamento', expense('2026-12-15', { amountCents: 1000 }))
      await env.conferir('2026-12-20', -1000)
      return env
    }

    it('importar_arquivo: a prévia lista, forçar sem liberação segura, com ela grava', async () => {
      const env = await existing()
      const file = {
        account: 'sintetico-corrente',
        contentBase64: Buffer.from(
          'Data;Descrição;Valor\n15/12/2026;sintetico-gasto;-10,00\n',
        ).toString('base64'),
      }
      const preview = await env.call('importar_arquivo', file)
      expect(preview).toMatchObject({
        novos: 0,
        foraPorPeriodoConferido: 0,
        totalNoPeriodoConferido: 1,
        duplicados: [{ podeForcar: true }],
        noPeriodoConferido: [{ precisaForcar: true, conferidaAte: CONFERRED }],
      })
      const forcarDuplicados = [
        (preview.duplicados as Array<{ identificador: string }>)[0]!.identificador,
      ]
      const forced = { ...file, dryRun: false, forcarDuplicados }
      expect(await env.call('importar_arquivo', forced)).toMatchObject({
        novos: 0,
        foraPorPeriodoConferido: 1,
        noPeriodoConferido: [{ precisaForcar: true }],
      })
      expect(
        await env.call('importar_arquivo', { ...forced, permitirPeriodoConferido: true }),
      ).toMatchObject({ novos: 1, foraPorPeriodoConferido: 0 })
    })

    it('importar_lancamentos: mesmo aviso na prévia e na gravação forçada', async () => {
      const env = await existing()
      const batch = {
        source: 'sintetico-lote',
        entries: [
          {
            externalId: 'sintetico-rep',
            date: '2026-12-15',
            amountCents: 1000,
            kind: 'expense',
            account: 'sintetico-corrente',
            description: 'sintetico-gasto',
          },
        ],
      }
      const listed = {
        reconciledPeriodEntries: [{ externalId: 'sintetico-rep', needsForce: true }],
      }
      expect(await env.call('importar_lancamentos', { ...batch, dryRun: true })).toMatchObject({
        ...listed,
        skippedByReconciledPeriod: 0,
      })
      expect(
        await env.call('importar_lancamentos', { ...batch, forcarDuplicados: ['sintetico-rep'] }),
      ).toMatchObject({ ...listed, imported: 0, skippedByReconciledPeriod: 1 })
    })
  })

  it('corta a lista em 100, informa o total e consulta as conferências uma vez', async () => {
    const env = setup()
    await env.conferir()
    const load = vi.spyOn(env.repo, 'findReconciledUntilByAccount')
    const many = Array.from({ length: 120 }, (_, index) => ({
      externalId: `sintetico-${index}`,
      date: '2026-12-15',
      amountCents: 100 + index,
      kind: 'expense',
      account: index % 2 ? 'sintetico-corrente' : 'sintetico-poupanca',
      description: `sintetico-item-${index}`,
    }))
    const result = await env.call('importar_lancamentos', {
      source: 'sintetico-lote',
      entries: many.map((item) => ({ ...item, account: 'sintetico-corrente' })),
      dryRun: true,
    })
    expect(result.reconciledPeriodEntries).toHaveLength(100)
    expect(result).toMatchObject({ reconciledPeriodTotal: 120, skippedByReconciledPeriod: 120 })
    load.mockClear()
    await env.call('importar_lancamentos', { source: 'sintetico-lote', entries: many })
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('conferência feita durante a gravação volta na lista do período, não como erro', async () => {
    const env = setup()
    await env.conferir()
    // A checagem da importação ainda não enxerga a conferência; o ledger, sim.
    vi.spyOn(env.repo, 'findReconciledUntilByAccount').mockResolvedValue(new Map())
    const result = await env.call('importar_lancamentos', { source: 'sintetico-lote', entries })
    expect(result).toMatchObject({
      imported: 1,
      issues: [],
      skippedByReconciledPeriod: 1,
      reconciledPeriodTotal: 1,
      reconciledPeriodEntries: [{ externalId: 'sintetico-1', reconciledUntil: CONFERRED }],
    })
  })

  it('desfazer a conferência libera o mesmo lançamento', async () => {
    const env = setup()
    await env.conferir()
    await expect(env.call('criar_lancamento', expense('2026-12-15'))).rejects.toThrow(CONFERRED)
    await env.recon.undoReconciliation(env.ctx, { accountId: 'a1', asOfDate: day(CONFERRED) })
    await env.call('criar_lancamento', expense('2026-12-15'))
  })

  it('só as escritas que mudam saldo ganham o parâmetro', () => {
    const shape = (name: string) =>
      Object.keys(
        (findTool(name, { writeEnabled: true })!.schema as never as { shape: object }).shape,
      )
    expect(shape('criar_compra_no_cartao')).toContain('permitirPeriodoConferido')
    expect(shape('pagar_fatura')).toContain('permitirPeriodoConferido')
    expect(shape('conferir_saldo')).not.toContain('permitirPeriodoConferido')
    expect(shape('desfazer_importacao')).not.toContain('permitirPeriodoConferido')
  })
})
