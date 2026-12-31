/**
 * QA da FC2-EX-38: `limitesDoCiclo` nos caminhos de cartão, texto e arquivo (serviços reais em
 * memória) e a presença do invólucro nas 19 escritas do registro.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  getBudgetCycle,
  getFlex,
  upsertBudgetCycle,
  upsertBudgetLine,
  type BudgetDeps,
  type BudgetLedgerRow,
} from '@/server/modules/budget'
import { createInMemoryBudgetRepository } from '@/server/modules/budget/infra/in-memory-budget-repository'
import { day, makeCardsEnv, USER } from '@/server/modules/cards/application/test-helpers'
import { createInMemoryIdempotencyRepository, createRunOnce } from '@/server/modules/idempotency'
import { importFile } from '@/server/modules/imports/application/import-file'
import type { FileImportDeps } from '@/server/modules/imports/application/ports'

import { findTool, type ToolDeps } from './registry'
import { NO_LIMIT_CHANGED, SPENDING_LIMIT_TOOLS } from './spending-limits'

const TODAY = '2026-10-20'
const CARD = 'sintetico-cartao'
const BANK = 'sintetico-conta'
const REQUEST_ID = '11111111-1111-4111-8111-111111111111'

const MARKET = {
  userId: USER,
  id: 'cat-mercado',
  key: 'supermercado',
  name: 'Mercado',
  parentId: null,
  icon: null,
  colorKey: null,
  isArchived: false,
}

async function setup(cycleDay = TODAY) {
  const env = makeCardsEnv({ today: TODAY })
  const rows = () => [...env.ledgerRepo.txns.values()]

  const { repo, store } = createInMemoryBudgetRepository({ categories: [MARKET] })
  const listRows = repo.listCycleTransactions
  repo.listCycleTransactions = async (userId, window) => {
    store.transactions = rows().map((txn) => {
      const original = txn.refundOfId ? env.ledgerRepo.txns.get(txn.refundOfId) : undefined
      return {
        userId: txn.userId,
        id: txn.id,
        date: txn.date.toISOString().slice(0, 10),
        amount: txn.amount,
        categoryId: txn.categoryId,
        kind: txn.kind as BudgetLedgerRow['kind'],
        status: txn.status as BudgetLedgerRow['status'],
        excludeFromBudget: txn.excludeFromBudget,
        tags: txn.tags,
        refundOf: original
          ? {
              kind: original.kind as BudgetLedgerRow['kind'],
              excludeFromBudget: original.excludeFromBudget,
              categoryId: original.categoryId,
              amount: original.amount,
            }
          : null,
      }
    })
    return listRows(userId, window)
  }
  const budget: BudgetDeps = { repo, income: { listIncomeRules: async () => [] } }
  await upsertBudgetCycle(USER, { today: cycleDay, flexCents: 300_000 }, budget)
  await upsertBudgetLine(
    USER,
    {
      today: cycleDay,
      bucket: 'FLEX',
      label: 'Mercado',
      categoryId: MARKET.id,
      plannedCents: 60_000,
    },
    budget,
  )

  const accounts = [
    { id: 'chk', name: BANK, type: 'CHECKING' as const, isArchived: false },
    { id: 'card', name: CARD, type: 'CREDIT_CARD' as const, isArchived: false },
  ]
  const categories = [{ id: MARKET.id, key: MARKET.key, name: MARKET.name, type: 'EXPENSE' }]
  const planning = {
    today: () => TODAY,
    listCategories: async () => [MARKET],
    listAccounts: async () => accounts,
    getFlex: vi.fn((userId: string, today: string) => getFlex(userId, { today }, budget)),
    getBudgetCycle: (userId: string, today: string) => getBudgetCycle(userId, { today }, budget),
  }

  const cartoes = {
    runOnce: createRunOnce(createInMemoryIdempotencyRepository()),
    listAccounts: async () => accounts,
    listCategories: async () => categories,
    createCardPurchase: (userId: string, input: never) =>
      env.svc.createCardPurchase({ userId }, input),
    deleteCardPurchase: (userId: string, id: string) => env.svc.deleteCardPurchase({ userId }, id),
    refundCardTransaction: (userId: string, input: never) =>
      env.svc.refundCardTransaction({ userId }, input),
    advanceInstallments: (userId: string, input: never) =>
      env.svc.advanceInstallments({ userId }, input),
  }

  const unused = async () => {
    throw new Error('não usado')
  }
  const fileDeps: FileImportDeps = {
    ledger: env.ledger,
    createRefund: (userId, input) => env.svc.createImportedRefund({ userId }, input),
    accounts: { list: async () => accounts, create: unused },
    categories: { list: async () => [], create: unused },
    batches: {
      findByFingerprint: async () => null,
      create: async (_userId, input) => ({
        id: 'sintetico-lote',
        fingerprint: input.fingerprint,
        accountId: input.accountId ?? null,
        status: 'PENDING' as const,
        newCount: 0,
        duplicateCount: 0,
      }),
      finish: async () => {},
      existingHashes: async (_userId, hashes) =>
        new Set(hashes.filter((hash) => rows().some((txn) => txn.importHash === hash))),
      listEntries: async () => [],
      listRecent: async () => [],
    },
    pdf: { read: unused },
  }
  const importacao = {
    listAccounts: async () => accounts,
    importFile: (userId: string, input: Parameters<typeof importFile>[2]) =>
      importFile(fileDeps, { userId }, input),
  }

  const captured = new Map<string, string>()
  const dividasRenda = {
    getCaptureContext: async () => ({
      today: TODAY,
      maxInstallments: 48,
      accounts: [
        { id: 'chk', name: BANK, type: 'CHECKING', issuerKey: null, cardConfigured: false },
      ],
      categories: [],
      defaultAccountId: 'chk',
    }),
    listMerchantMemory: async () => ({ merchants: [], recent: [] }),
    previewDraft: async () => ({ status: 'CLEARED', statement: null, schedule: [] }),
    async createFromDraft(userId: string, body: { clientRequestId: string; amountCents: number }) {
      const known = captured.get(body.clientRequestId)
      if (known) return { transactionIds: [known], duplicate: true }
      const { transaction } = await env.ledger.createTransaction(
        { userId },
        {
          accountId: 'chk',
          kind: 'EXPENSE',
          amount: body.amountCents,
          date: day(TODAY),
          description: 'sintetico-texto',
        },
      )
      captured.set(body.clientRequestId, transaction.id)
      return {
        transactionIds: [transaction.id],
        duplicate: false,
        status: 'CLEARED',
        statement: null,
        undoToken: body.clientRequestId,
      }
    },
  }

  const contas = {
    listAccounts: async () => ({ accounts }),
    listCategories: async () => categories,
    async createTransaction(userId: string, input: never) {
      const created = await env.ledger.createTransaction({ userId }, input)
      return { ...created, duplicate: false }
    },
  }

  const deps = {
    dominios: { cartoes, importacao, dividasRenda, contas, planejamento: planning },
  } as unknown as ToolDeps
  const call = async (name: string, args: object) =>
    (await findTool(name, { writeEnabled: true })!.run(deps, { userId: USER }, args)) as Result &
      Record<string, never>

  return { env, call, planning }
}

type Result = {
  limitesDoCiclo?: {
    mudaram: Array<{ nome: string; diferencaNoGasto: number; restante: number }>
    motivo?: string
  }
}
const summary = (result: Result) =>
  result.limitesDoCiclo!.mudaram.map((item) => [item.nome, item.diferencaNoGasto, item.restante])

const nothing = { mudaram: [], motivo: NO_LIMIT_CHANGED }

describe('limitesDoCiclo nas tools de cartão', () => {
  const buy = {
    card: CARD,
    date: TODAY,
    amountCents: 30_000,
    description: 'sintetico-compra',
    category: MARKET.key,
  }

  it('compra parcelada conta só a parcela do ciclo; estorno e exclusão devolvem', async () => {
    const t = await setup()
    const created = await t.call('criar_compra_no_cartao', {
      ...buy,
      installments: 3,
      clientRequestId: 'sintetico-compra-1',
    })
    expect(summary(created)).toEqual([['Mercado', 100, 500]])
    expect(created).toHaveProperty('parcelas')

    const again = await t.call('criar_compra_no_cartao', {
      ...buy,
      installments: 3,
      clientRequestId: 'sintetico-compra-1',
    })
    expect(again).toMatchObject({ jaExistia: true, limitesDoCiclo: nothing })

    const parcelas = (created as unknown as { parcelas: Array<{ lancamentoId: string }> }).parcelas
    const refunded = await t.call('estornar_compra_no_cartao', {
      transactionId: parcelas[0]!.lancamentoId,
      amountCents: 4_000,
      date: TODAY,
    })
    expect(summary(refunded)).toEqual([['Mercado', -40, 540]])

    const other = await t.call('criar_compra_no_cartao', { ...buy, amountCents: 5_000 })
    const removed = await t.call('excluir_compra_no_cartao', {
      purchaseId: (other as unknown as { compraId: string }).compraId,
    })
    expect(summary(removed)).toEqual([['Mercado', -50, 540]])
  })

  it('antecipar parcela traz o valor para o ciclo, já com o desconto', async () => {
    const t = await setup()
    const created = await t.call('criar_compra_no_cartao', { ...buy, installments: 3 })
    const advanced = await t.call('antecipar_parcelas', {
      purchaseId: (created as unknown as { compraId: string }).compraId,
      installmentNumbers: [3],
      date: TODAY,
      discountCents: 1_000,
    })
    expect(summary(advanced)).toEqual([['Mercado', 90, 410]])
  })
})

describe('limitesDoCiclo em lancar_por_texto', () => {
  const text = 'sintetico-loja 23,90'

  it('prévia não lê; gravar devolve o limite; repetir não muda nada', async () => {
    const t = await setup()
    const preview = await t.call('lancar_por_texto', { text, dryRun: true })
    expect(preview).not.toHaveProperty('limitesDoCiclo')
    expect(t.planning.getFlex).not.toHaveBeenCalled()

    const saved = await t.call('lancar_por_texto', { text, clientRequestId: REQUEST_ID })
    expect(saved).toMatchObject({ gravado: true, desfazerCom: REQUEST_ID })
    expect(summary(saved)).toEqual([['Lazer e outros', 23.9, 2376.1]])

    const again = await t.call('lancar_por_texto', { text, clientRequestId: REQUEST_ID })
    expect(again).toMatchObject({ duplicado: true, limitesDoCiclo: nothing })
  })
})

describe('limitesDoCiclo em importar_arquivo', () => {
  const args = {
    account: BANK,
    contentBase64: Buffer.from(
      '20/10/2026;sintetico um;-45,90\n20/10/2026;sintetico dois;-10,00\n',
    ).toString('base64'),
    mapping: {
      delimiter: ';',
      encoding: 'utf-8',
      skipRows: 0,
      hasHeader: false,
      dateColumn: 0,
      dateFormat: 'dd/MM/yyyy',
      descriptionColumn: 1,
      amountMode: 'SIGNED',
      amountColumn: 2,
      invertSign: false,
      decimalSeparator: ',',
    },
  }

  it('sem dryRun é prévia (não lê); gravando soma o lote numa leitura antes e outra depois', async () => {
    const t = await setup()
    const preview = await t.call('importar_arquivo', args)
    expect(preview).toMatchObject({ previa: true })
    expect(preview).not.toHaveProperty('limitesDoCiclo')
    expect(t.planning.getFlex).not.toHaveBeenCalled()

    const saved = await t.call('importar_arquivo', { ...args, dryRun: false })
    expect(saved).toMatchObject({ previa: false, novos: 2 })
    expect(summary(saved)).toEqual([['Lazer e outros', 55.9, 2344.1]])
    expect(t.planning.getFlex).toHaveBeenCalledTimes(2)

    const again = await t.call('importar_arquivo', { ...args, dryRun: false })
    expect(again).toMatchObject({ novos: 0, limitesDoCiclo: nothing })
  })
})

describe('invólucro sobre a trava de período conferido', () => {
  const args = {
    date: TODAY,
    amountCents: 1_000,
    kind: 'expense',
    account: BANK,
    category: MARKET.key,
    description: 'sintetico-gasto',
  }

  it('a recusa sobe igual; liberado, a resposta traz os dois blocos', async () => {
    const t = await setup()
    t.env.ledgerRepo.reconciledUntil = () => day(TODAY)

    await expect(t.call('criar_lancamento', args)).rejects.toThrow('permitirPeriodoConferido')
    const saved = await t.call('criar_lancamento', { ...args, permitirPeriodoConferido: true })
    expect(saved).toHaveProperty('periodoConferido')
    expect(summary(saved)).toEqual([['Mercado', 10, 590]])
  })
})

describe('limites em consultar_orcamento no ciclo herdado', () => {
  it('restante e dentroDe saem das linhas herdadas', async () => {
    const t = await setup('2026-09-20')
    const view = await t.call('consultar_orcamento', {})
    expect(view).toMatchObject({
      linhas: [{ nome: 'Mercado', gasto: 0, restante: 600, dentroDe: null }],
    })
  })
})

describe('as 19 escritas do registro passam pelo invólucro', () => {
  const id = 'sintetico-id'
  const VALID_ARGS: Record<string, object> = {
    criar_lancamento: {
      date: TODAY,
      amountCents: 100,
      kind: 'expense',
      account: BANK,
      description: 'sintetico',
    },
    lancar_por_texto: { text: 'sintetico 1,00', clientRequestId: REQUEST_ID },
    criar_compra_no_cartao: { card: CARD, date: TODAY, amountCents: 100, description: 'sintetico' },
    excluir_compra_no_cartao: { purchaseId: id },
    estornar_compra_no_cartao: { transactionId: id, amountCents: 100, date: TODAY },
    antecipar_parcelas: { purchaseId: id, installmentNumbers: [2], date: TODAY },
    importar_lancamentos: {
      source: 'sintetico',
      entries: [
        {
          externalId: '1',
          date: TODAY,
          amountCents: 100,
          kind: 'expense',
          account: BANK,
          description: 'sintetico',
        },
      ],
    },
    importar_arquivo: { account: BANK, contentBase64: 'c2ludGV0aWNv', dryRun: false },
    desfazer_importacao: { id, dryRun: false },
    desfazer_lancamento_por_texto: { clientRequestId: REQUEST_ID },
    atualizar_lancamento: { id, description: 'sintetico' },
    excluir_lancamento: { id },
    revisar_lancamento: { id, acceptSuggestion: true },
    revisar_em_lote: { ids: [id], acceptSuggestions: true },
    confirmar_previsto: { transactionId: id },
    casar_lancamento_com_previsto: { idLancamento: id, idPrevisto: 'sintetico-previsto' },
    vincular_estorno: { estornoId: id, gastoId: 'sintetico-gasto' },
    desvincular_estorno: { estornoId: id },
    aplicar_vinculos_de_estorno: { dryRun: false },
  }

  /** Qualquer chamada ao domínio falha na hora: só interessa a leitura anterior à escrita. */
  const broken = new Proxy(
    {},
    {
      get: (_target, property) =>
        property === 'then'
          ? undefined
          : () => {
              throw new Error('sintetico')
            },
    },
  )

  it('há argumentos para todas', () => {
    expect(Object.keys(VALID_ARGS).sort()).toEqual([...SPENDING_LIMIT_TOOLS].sort())
  })

  it.each(Object.entries(VALID_ARGS))('%s lê os limites antes de escrever', async (name, args) => {
    const getFlexSpy = vi.fn(async () => ({}))
    const planning = { today: () => TODAY, getFlex: getFlexSpy }
    const dominios = new Proxy(
      { planejamento: planning },
      {
        has: () => true,
        get: (target, property) =>
          property === 'planejamento' ? target.planejamento : (broken as object),
      },
    )
    const deps = new Proxy(
      { dominios },
      {
        get: (target, property) =>
          property === 'dominios'
            ? target.dominios
            : () => {
                throw new Error('sintetico')
              },
      },
    ) as unknown as ToolDeps

    await expect(
      findTool(name, { writeEnabled: true })!.run(deps, { userId: USER }, args),
    ).rejects.toThrow()
    expect(getFlexSpy).toHaveBeenCalledTimes(1)
  })
})
