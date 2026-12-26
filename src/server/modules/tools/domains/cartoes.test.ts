import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { USER, makeCardsEnv } from '@/server/modules/cards/application/test-helpers'
import { createInMemoryIdempotencyRepository, createRunOnce } from '@/server/modules/idempotency'

import { ToolError } from '../kit'
import { CARTOES_TOOLS, type CartoesDeps } from './cartoes'

const CARD = 'sintetico-cartao'
const BANK = 'sintetico-corrente'

/** Deps falsas: o serviço de cartões sobre ledger e repositório em memória. */
function setup() {
  const env = makeCardsEnv()
  const { svc, cardsRepo } = env
  const deps: CartoesDeps = {
    runOnce: createRunOnce(createInMemoryIdempotencyRepository()),
    async listAccounts() {
      return [
        { id: 'card', name: CARD, type: 'CREDIT_CARD', isArchived: false },
        { id: 'chk', name: BANK, type: 'CHECKING', isArchived: false },
      ]
    },
    async listCategories() {
      return [{ id: 'cat-1', key: 'sintetico-mercado', name: 'Mercado', type: 'EXPENSE' }]
    },
    listPurchases: (userId, accountId) => cardsRepo.listPurchases(userId, accountId),
    getCardOverview: (userId, accountId) => svc.getCardOverview({ userId }, accountId),
    listStatements: (userId, accountId) => svc.listStatements({ userId }, accountId),
    getStatementDetail: (userId, statementId) => svc.getStatementDetail({ userId }, statementId),
    createCardPurchase: (userId, input) => svc.createCardPurchase({ userId }, input),
    deleteCardPurchase: (userId, purchaseId) => svc.deleteCardPurchase({ userId }, purchaseId),
    payStatement: (userId, input) => svc.payStatement({ userId }, input),
    moveTransactionToStatement: (userId, input) =>
      svc.moveTransactionToStatement({ userId }, input),
    refundCardTransaction: (userId, input) => svc.refundCardTransaction({ userId }, input),
    advanceInstallments: (userId, input) => svc.advanceInstallments({ userId }, input),
    rebuildCardStatements: (userId, input) => svc.rebuildCardStatements({ userId }, input),
  }
  const call = async <T = Record<string, unknown>>(name: string, args: unknown) => {
    const tool = CARTOES_TOOLS.find((t) => t.name === name)!
    return (await tool.run(deps, { userId: USER }, args)) as T
  }
  const buy = (extra: Record<string, unknown> = {}) =>
    call<{ compraId: string; parcelas: Array<{ fatura: string; lancamentoId: string }> }>(
      'criar_compra_no_cartao',
      {
        card: CARD,
        date: '2026-10-02',
        amountCents: 30_000,
        description: 'sintetico-compra',
        ...extra,
      },
    )
  return { env, call, buy, deps }
}

type Statement = { fatura: string; total: number; pago: number; emAberto: number }

describe('tools de cartão', () => {
  it('publica schemas em JSON Schema e marca escrita e exclusão', () => {
    for (const tool of CARTOES_TOOLS) {
      expect(() => z.toJSONSchema(tool.schema, { io: 'input' })).not.toThrow()
    }
    const writes = CARTOES_TOOLS.filter((t) => t.write).map((t) => t.name)
    expect(writes).toHaveLength(7)
    expect(CARTOES_TOOLS.filter((t) => t.destructive).map((t) => t.name)).toEqual([
      'excluir_compra_no_cartao',
    ])
  })

  it('separa cobrado de previsto nas três leituras', async () => {
    const { env, call, buy } = setup()
    await buy({ amountCents: 80_000 })
    await env.ledger.createTransaction(
      { userId: USER },
      {
        accountId: 'card',
        kind: 'EXPENSE',
        amount: 60_000,
        date: new Date('2026-10-08T12:00:00.000Z'),
        description: 'sintetico-assinatura',
        status: 'PLANNED',
        seriesId: 'sintetico-serie',
      },
    )
    const expected = { total: 800, emAberto: 800, previstoAteFechamento: 600 }

    const list = await call<{ faturas: Statement[] }>('listar_faturas', { card: CARD })
    expect(list.faturas[0]).toMatchObject(expected)

    const resumo = await call('resumo_do_cartao', { card: CARD })
    expect(resumo).toMatchObject({ usado: 800, faturaAtual: expected })

    const detail = await call<{ fatura: Statement; lancamentos: unknown[] }>('detalhar_fatura', {
      card: CARD,
      month: list.faturas[0]!.fatura,
    })
    expect(detail.fatura).toMatchObject(expected)
    expect(detail.lancamentos).toEqual([
      expect.objectContaining({ descricao: 'sintetico-compra', previsto: false }),
      expect.objectContaining({ descricao: 'sintetico-assinatura', previsto: true }),
    ])
  })

  it('cria compra parcelada, resume, lista e detalha com o id da compra', async () => {
    const { call, buy } = setup()
    const created = await buy({ installments: 3, category: 'mercado' })
    expect(created.parcelas).toHaveLength(3)

    const resumo = await call('resumo_do_cartao', { card: ` ${CARD.toUpperCase()} ` })
    expect(resumo).toMatchObject({ limite: 5000, usado: 300, disponivel: 4700 })

    const list = await call<{ compras: Array<{ compraId: string }> }>('listar_compras_parceladas', {
      card: CARD,
    })
    expect(list.compras.map((c) => c.compraId)).toEqual([created.compraId])

    const detail = await call<{ lancamentos: unknown[] }>('detalhar_fatura', {
      card: CARD,
      month: created.parcelas[0]!.fatura,
    })
    expect(detail.lancamentos).toEqual([
      expect.objectContaining({
        compraId: created.compraId,
        parcela: '1/3',
        valor: -100,
        categoria: 'Mercado',
      }),
    ])
  })

  it('paga a fatura, estorna, move e exclui', async () => {
    const { env, call, buy } = setup()
    await env.fund('chk', 100_000)
    const first = await buy()
    const month = first.parcelas[0]!.fatura

    const paid = await call<{ fatura: Statement }>('pagar_fatura', {
      card: CARD,
      month,
      sourceAccount: BANK,
      amountCents: 10_000,
      date: '2026-10-05',
    })
    expect(paid.fatura).toMatchObject({ total: 300, pago: 100, emAberto: 200 })

    const refund = await call<{ aindaEstornavel: number }>('estornar_compra_no_cartao', {
      transactionId: first.parcelas[0]!.lancamentoId,
      amountCents: 5_000,
      date: '2026-10-05',
    })
    expect(refund.aindaEstornavel).toBe(250)

    const second = await buy({ amountCents: 2_000 })
    const moved = await call<{ destino: Statement }>('mover_lancamento_de_fatura', {
      transactionId: second.parcelas[0]!.lancamentoId,
      targetMonth: '2026-11',
    })
    expect(moved.destino.fatura).toBe('2026-11')

    await expect(
      call('excluir_compra_no_cartao', { purchaseId: second.compraId }),
    ).resolves.toMatchObject({ ok: true, lancamentosApagados: 1 })
    env.expectConsistent()
  })

  it('antecipa parcelas e recalcula as faturas', async () => {
    const { env, call, buy } = setup()
    const created = await buy({ installments: 3 })
    await expect(
      call('antecipar_parcelas', {
        purchaseId: created.compraId,
        installmentNumbers: [3],
        date: '2026-10-05',
        discountCents: 1_000,
      }),
    ).resolves.toMatchObject({ valorOriginal: 100, valorPago: 90, desconto: 10 })
    await expect(call('recalcular_faturas', { card: CARD })).resolves.toMatchObject({
      cartao: CARD,
    })
    env.expectConsistent()
  })

  it('traduz erros de uso e de domínio para ToolError', async () => {
    const { call, buy } = setup()
    await expect(call('listar_faturas', { card: 'sintetico-outro' })).rejects.toThrow(
      'Conta não encontrada',
    )
    await expect(call('listar_faturas', { card: BANK })).rejects.toThrow('não é um cartão')
    await expect(buy({ category: 'sintetico-nada' })).rejects.toThrow(ToolError)
    await expect(call('detalhar_fatura', {})).rejects.toThrow('Informe statementId')
    await expect(call('excluir_compra_no_cartao', { purchaseId: 'x' })).rejects.toThrow(ToolError)
    await expect(buy({ date: '2026-02-31' })).rejects.toThrow('Data inexistente')
  })
})

describe('idempotência por clientRequestId (cartão)', () => {
  const retry = { clientRequestId: 'sintetico-pedido-1' }

  it('repetir a compra devolve a original e não duplica; sem chave, grava de novo', async () => {
    const { call, buy } = setup()
    const first = await buy({ ...retry, installments: 2 })
    const again = await buy({ ...retry, installments: 2 })
    expect(again).toEqual({ ...first, jaExistia: true })
    expect(first).toMatchObject({ jaExistia: false })
    expect(await call('resumo_do_cartao', { card: CARD })).toMatchObject({ usado: 300 })

    expect(await buy()).not.toHaveProperty('jaExistia')
    expect(await call('resumo_do_cartao', { card: CARD })).toMatchObject({ usado: 600 })
  })

  it('repetir o pagamento parcial não paga duas vezes', async () => {
    const { call, buy } = setup()
    const { parcelas } = await buy()
    const args = {
      card: CARD,
      month: parcelas[0]!.fatura,
      sourceAccount: BANK,
      amountCents: 10_000,
      date: '2026-10-05',
      ...retry,
    }
    const first = await call<{ fatura: Statement }>('pagar_fatura', args)
    const again = await call<{ fatura: Statement }>('pagar_fatura', args)
    expect(again).toEqual({ ...first, jaExistia: true })
    expect(again.fatura.pago).toBe(100)
  })

  it('erro na ação libera a chave para nova tentativa', async () => {
    const { buy } = setup()
    await expect(buy({ ...retry, category: 'sintetico-inexistente' })).rejects.toThrow(ToolError)
    await expect(buy({ ...retry, amountCents: 1, installments: 2 })).rejects.toThrow()
    expect(await buy(retry)).toMatchObject({ jaExistia: false })
  })
})

describe('criar_compra_no_cartao e assinatura (FC2-EX-13)', () => {
  it('só a compra à vista procura a ocorrência, e falha no matching não derruba a compra', async () => {
    const { call, deps } = setup()
    const seen: string[] = []
    deps.adoptOccurrence = async (_userId, transactionId) => {
      seen.push(transactionId)
      throw new Error('sintetico')
    }
    const buy = (installments: number) =>
      call<{ parcelas: Array<{ lancamentoId: string }> }>('criar_compra_no_cartao', {
        card: CARD,
        date: '2026-10-02',
        amountCents: 6_000,
        installments,
        description: 'sintetico-assinatura',
      })
    const single = await buy(1)
    await buy(3)
    expect(seen).toEqual([single.parcelas[0]!.lancamentoId])
  })
})

describe('estabelecimento na compra', () => {
  it('criar_compra_no_cartao grava o merchantId nas parcelas', async () => {
    const { env, buy } = setup()
    const { parcelas } = await buy({ merchantId: 'sintetico-loja' })
    const txn = await env.ledger.getTransaction({ userId: USER }, parcelas[0]!.lancamentoId)
    expect(txn.merchantId).toBe('sintetico-loja')
  })
})
