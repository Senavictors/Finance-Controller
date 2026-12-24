import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerAfterCreate } from './after-create-hooks'
import {
  OTHER_REQUEST_ID,
  OTHER_USER,
  REQUEST_ID,
  USER,
  draft,
  makeCaptureEnv,
  noon,
} from './test-helpers'

type Env = ReturnType<typeof makeCaptureEnv>

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
  return undefined
}
const txnsOf = (env: Env) => [...env.ledgerRepo.txns.values()]
const spy = () => vi.spyOn(console, 'error').mockImplementation(() => {})
const cardDraft = (count: number | null, amountCents = 240_000) =>
  draft({ accountId: 'card', amountCents, installments: count ? { count } : null })
const transfer = () => draft({ kind: 'TRANSFER', toAccountId: 'sav', amountCents: 10_000 })

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
})

describe('createFromDraft em conta de caixa', () => {
  it('despesa altera o saldo cleared em exatamente o valor', async () => {
    const env = makeCaptureEnv()
    const result = await env.capture.createFromDraft(
      USER,
      draft({
        categoryId: 'food',
        rawText: 'texto original',
        tags: ['Casa', 'casa '],
        userLockedFields: ['categoryId'],
      }),
    )
    expect(result).toEqual({
      transactionIds: [expect.any(String)],
      purchaseId: null,
      statement: null,
      impactsCycleCash: true,
      status: 'CLEARED',
      undoToken: REQUEST_ID,
      duplicate: false,
    })
    expect(env.cleared('chk')).toBe(-4290)
    expect(txnsOf(env)[0]).toMatchObject({
      occurrenceKey: `capture:${REQUEST_ID}`,
      review: 'REVIEWED',
      source: 'QUICKADD',
      rawDescription: 'texto original',
      tags: ['casa'],
      categorySource: 'USER',
      userLocked: {},
    })
    env.expectConsistent()
  })

  it('data futura nasce PLANNED sem tocar o cleared', async () => {
    const env = makeCaptureEnv()
    const result = await env.capture.createFromDraft(USER, draft({ date: noon('2026-10-06') }))
    expect(result.status).toBe('PLANNED')
    expect(env.ledgerRepo.balances.get('chk')).toMatchObject({
      balanceCleared: 0,
      balancePlanned: -4290,
    })
  })

  it('entrada soma ao saldo', async () => {
    const env = makeCaptureEnv()
    await env.capture.createFromDraft(USER, draft({ kind: 'INCOME', categoryId: 'pay' }))
    expect(env.cleared('chk')).toBe(4290)
  })

  it('estorno vira ajuste positivo com a tag que os relatórios abatem', async () => {
    const env = makeCaptureEnv()
    await env.capture.createFromDraft(
      USER,
      draft({ kind: 'INCOME', isRefund: true, categoryId: 'food' }),
    )
    expect(txnsOf(env)[0]).toMatchObject({ kind: 'ADJUSTMENT', amount: 4290, tags: ['estorno'] })
  })
})

describe('createFromDraft no cartão', () => {
  it('à vista: um lançamento na fatura do ciclo, com a chave', async () => {
    const env = makeCaptureEnv()
    const result = await env.capture.createFromDraft(USER, cardDraft(null, 4290))
    expect(result).toMatchObject({
      purchaseId: expect.any(String),
      statement: {
        key: '2026-10',
        closingDate: '2026-10-10',
        dueDate: '2026-10-17',
        isCurrent: true,
      },
      impactsCycleCash: true,
      status: 'CLEARED',
    })
    expect(result.transactionIds).toHaveLength(1)
    expect(txnsOf(env)[0]).toMatchObject({
      occurrenceKey: `capture:${REQUEST_ID}`,
      amount: -4290,
      status: 'PENDING',
    })
    env.expectConsistent()
  })

  it('10x de 240000: dez parcelas de 24000 em dez faturas consecutivas', async () => {
    const env = makeCaptureEnv()
    const result = await env.capture.createFromDraft(USER, {
      ...cardDraft(10),
      tags: ['viagem'],
    })
    expect(result.transactionIds).toHaveLength(10)
    const rows = txnsOf(env)
    expect(rows.map((t) => t.amount)).toEqual(Array(10).fill(-24_000))
    expect(rows.map((t) => t.statementKey)).toEqual([
      '2026-10',
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
      '2027-03',
      '2027-04',
      '2027-05',
      '2027-06',
      '2027-07',
    ])
    expect(rows.every((t) => t.tags[0] === 'viagem')).toBe(true)
    expect(rows.every((t) => Object.keys(t.userLocked).length === 0)).toBe(true)
    env.expectConsistent()
  })

  it('10000 em 3x: 3334 + 3333 + 3333', async () => {
    const env = makeCaptureEnv()
    await env.capture.createFromDraft(USER, cardDraft(3, 10_000))
    expect(txnsOf(env).map((t) => t.amount)).toEqual([-3334, -3333, -3333])
  })

  it('falha ao gravar as tags não desfaz a compra', async () => {
    const env = makeCaptureEnv()
    const log = spy()
    vi.spyOn(env.deps.ledger, 'updateTransaction').mockRejectedValueOnce(new Error('x'))
    const result = await env.capture.createFromDraft(USER, { ...cardDraft(2), tags: ['a'] })
    expect(result.transactionIds).toHaveLength(2)
    expect(log).toHaveBeenCalled()
  })

  it('se a chave não grava, apaga a compra e relança', async () => {
    const env = makeCaptureEnv()
    vi.spyOn(env.deps.ledger, 'setTransactionLinks').mockRejectedValueOnce(new Error('falhou'))
    await expect(env.capture.createFromDraft(USER, cardDraft(3))).rejects.toThrow('falhou')
    expect(txnsOf(env)).toHaveLength(0)
    expect(env.cardsRepo.purchases.size).toBe(0)
    env.expectConsistent()
  })

  it('compensação que também falha preserva o erro original', async () => {
    const env = makeCaptureEnv()
    const log = spy()
    vi.spyOn(env.deps.ledger, 'setTransactionLinks').mockRejectedValueOnce(new Error('chave'))
    vi.spyOn(env.deps.cards, 'deleteCardPurchase').mockRejectedValueOnce(new Error('apagar'))
    await expect(env.capture.createFromDraft(USER, cardDraft(2))).rejects.toThrow('chave')
    expect(log).toHaveBeenCalled()
  })
})

describe('transferência', () => {
  it('cria o par e move os saldos em sentidos opostos', async () => {
    const env = makeCaptureEnv()
    const result = await env.capture.createFromDraft(USER, transfer())
    expect(result.transactionIds).toHaveLength(2)
    expect(env.cleared('chk')).toBe(-10_000)
    expect(env.cleared('sav')).toBe(10_000)
    env.expectConsistent()
  })

  it('destino cartão e origem cartão são rejeitados', async () => {
    const env = makeCaptureEnv()
    expect(
      await codeOf(env.capture.createFromDraft(USER, { ...transfer(), toAccountId: 'card' })),
    ).toBe('CAPTURE_TRANSFER_TO_CARD_USE_PAYMENT')
    expect(
      await codeOf(env.capture.createFromDraft(USER, { ...transfer(), accountId: 'card' })),
    ).toBe('LEDGER_CARD_TRANSFER_SOURCE')
    expect(txnsOf(env)).toHaveLength(0)
  })

  it('falha na segunda perna não grava nada', async () => {
    const env = makeCaptureEnv()
    env.ledgerRepo.failOn('insertTxn', 2)
    await expect(env.capture.createFromDraft(USER, transfer())).rejects.toThrow()
    expect(txnsOf(env)).toHaveLength(0)
    expect(env.cleared('chk')).toBe(0)
  })
})

describe('idempotência', () => {
  it.each([
    ['conta', draft(), 1],
    ['transferência', transfer(), 2],
    ['cartão', cardDraft(3), 3],
    ['futuro', draft({ date: noon('2026-11-01') }), 1],
  ])('%s: a segunda chamada devolve o mesmo resultado sem escrever', async (_n, input, rows) => {
    const env = makeCaptureEnv()
    const hook = vi.fn()
    cleanups.push(registerAfterCreate(hook))
    const first = await env.capture.createFromDraft(USER, input)
    const second = await env.capture.createFromDraft(USER, input)
    expect(second).toEqual({ ...first, duplicate: true })
    expect(txnsOf(env)).toHaveLength(rows)
    expect(hook).toHaveBeenCalledTimes(1)
  })

  // O repositório em memória confere a unicidade antes de um `await` na inserção; a corrida em
  // conta e transferência é simulada fazendo a segunda chamada não ver a primeira na busca.
  it.each([
    ['conta', draft(), 1],
    ['transferência', transfer(), 2],
  ])('%s: quem perde a corrida recebe o resultado do vencedor', async (_n, input, rows) => {
    const env = makeCaptureEnv()
    const first = await env.capture.createFromDraft(USER, input)
    vi.spyOn(env.deps.ledger, 'listTransactions').mockResolvedValueOnce({
      items: [],
      nextCursor: null,
    })
    const second = await env.capture.createFromDraft(USER, input)
    expect(second).toEqual({ ...first, duplicate: true })
    expect(txnsOf(env)).toHaveLength(rows)
    env.expectConsistent()
  })

  it('cartão: duas requisições simultâneas gravam uma vez', async () => {
    const env = makeCaptureEnv()
    const results = await Promise.all([
      env.capture.createFromDraft(USER, cardDraft(3)),
      env.capture.createFromDraft(USER, cardDraft(3)),
    ])
    expect(results.map((r) => r.duplicate).sort()).toEqual([false, true])
    expect(results[0]!.transactionIds).toEqual(results[1]!.transactionIds)
    expect(txnsOf(env)).toHaveLength(3)
    expect(env.cardsRepo.purchases.size).toBe(1)
    env.expectConsistent()
  })

  it('recusa identificador que não é UUID', async () => {
    const env = makeCaptureEnv()
    expect(
      await codeOf(env.capture.createFromDraft(USER, draft({ clientRequestId: '1111' }))),
    ).toBe('CAPTURE_INVALID_INPUT')
  })
})

describe('recusas', () => {
  it.each([
    ['CAPTURE_CARD_REFUND_UNSUPPORTED', { kind: 'INCOME', isRefund: true, accountId: 'card' }],
    ['CAPTURE_CARD_INCOME_UNSUPPORTED', { kind: 'INCOME', accountId: 'card' }],
    ['CAPTURE_CARD_NOT_CONFIGURED', { accountId: 'loose' }],
    ['CAPTURE_INSTALLMENTS_REQUIRE_CARD', { installments: { count: 2 } }],
    [
      'CAPTURE_INSTALLMENT_TOO_SMALL',
      { accountId: 'card', amountCents: 1, installments: { count: 12 } },
    ],
    ['CAPTURE_ACCOUNT_ARCHIVED', { accountId: 'old' }],
    ['CAPTURE_ACCOUNT_ARCHIVED', { accountId: 'old', kind: 'INCOME', isRefund: true }],
    ['CAPTURE_ACCOUNT_ARCHIVED', { kind: 'TRANSFER', toAccountId: 'old' }],
    ['CAPTURE_ACCOUNT_NOT_FOUND', { accountId: 'other-chk' }],
    ['CAPTURE_CATEGORY_TYPE_MISMATCH', { categoryId: 'pay' }],
    ['CAPTURE_CATEGORY_TYPE_MISMATCH', { kind: 'INCOME', categoryId: 'food' }],
    ['CAPTURE_CATEGORY_TYPE_MISMATCH', { kind: 'INCOME', isRefund: true, categoryId: 'pay' }],
    ['CAPTURE_CATEGORY_NOT_FOUND', { categoryId: 'foreign' }],
    ['CAPTURE_CATEGORY_NOT_FOUND', { categoryId: 'gone' }],
    ['CAPTURE_INVALID_INPUT', { isRefund: true }],
    ['CAPTURE_INVALID_INPUT', { kind: 'TRANSFER', toAccountId: 'chk' }],
  ] as const)('%s', async (code, overrides) => {
    const env = makeCaptureEnv()
    expect(await codeOf(env.capture.createFromDraft(USER, draft(overrides)))).toBe(code)
    expect(txnsOf(env)).toHaveLength(0)
  })
})

describe('undoCapture', () => {
  it.each([
    ['conta', draft()],
    ['transferência', transfer()],
    ['cartão', cardDraft(3)],
  ])('%s: apaga e restaura os saldos', async (_n, input) => {
    const env = makeCaptureEnv()
    const created = await env.capture.createFromDraft(USER, input)
    env.advance(10 * 60 * 1000)
    const undone = await env.capture.undoCapture(USER, created.undoToken)
    expect(undone.transactionIds.sort()).toEqual([...created.transactionIds].sort())
    expect(txnsOf(env)).toHaveLength(0)
    for (const id of ['chk', 'sav', 'card']) expect(env.cleared(id)).toBe(0)
    env.expectConsistent()
    expect(await codeOf(env.capture.undoCapture(USER, created.undoToken))).toBe('CAPTURE_NOT_FOUND')
  })

  it('expira depois de 10 minutos', async () => {
    const env = makeCaptureEnv()
    await env.capture.createFromDraft(USER, draft())
    env.advance(10 * 60 * 1000 + 1)
    expect(await codeOf(env.capture.undoCapture(USER, REQUEST_ID))).toBe('CAPTURE_UNDO_EXPIRED')
    expect(txnsOf(env)).toHaveLength(1)
  })

  it('recusa após edição de uma parcela ou da outra perna', async () => {
    const env = makeCaptureEnv()
    const card = await env.capture.createFromDraft(USER, cardDraft(3))
    await env.ledger.updateTransaction(env.ctx, card.transactionIds[2]!, { notes: 'editado' })
    expect(await codeOf(env.capture.undoCapture(USER, REQUEST_ID))).toBe('CAPTURE_UNDO_NOT_ALLOWED')

    const pair = await env.capture.createFromDraft(USER, {
      ...transfer(),
      clientRequestId: OTHER_REQUEST_ID,
    })
    await env.ledger.updateTransaction(env.ctx, pair.transactionIds[1]!, { notes: 'editado' })
    expect(await codeOf(env.capture.undoCapture(USER, OTHER_REQUEST_ID))).toBe(
      'CAPTURE_UNDO_NOT_ALLOWED',
    )
    expect(txnsOf(env)).toHaveLength(5)
  })

  it('recusa conciliado', async () => {
    const env = makeCaptureEnv()
    const created = await env.capture.createFromDraft(USER, draft())
    await env.ledger.changeTransactionStatus(env.ctx, created.transactionIds[0]!, 'RECONCILED')
    expect(await codeOf(env.capture.undoCapture(USER, REQUEST_ID))).toBe('CAPTURE_UNDO_NOT_ALLOWED')
  })

  it('recusa compra com fatura paga', async () => {
    const env = makeCaptureEnv()
    await env.fund('chk', 100_000)
    await env.capture.createFromDraft(USER, cardDraft(null, 4290))
    await env.svc.payStatement(env.ctx, {
      statementId: env.statementByKey('card', '2026-10').id,
      sourceAccountId: 'chk',
      amount: 4290,
      date: noon('2026-10-05'),
    })
    expect(await codeOf(env.capture.undoCapture(USER, REQUEST_ID))).toBe(
      'PURCHASE_HAS_PAID_INSTALLMENTS',
    )
    expect(env.cardsRepo.purchases.size).toBe(1)
  })

  it('outro usuário não enxerga nem desfaz', async () => {
    const env = makeCaptureEnv()
    await env.capture.createFromDraft(USER, draft())
    expect(await codeOf(env.capture.undoCapture(OTHER_USER, REQUEST_ID))).toBe('CAPTURE_NOT_FOUND')
    // O mesmo identificador em outro usuário é outra captura.
    const other = await env.capture.createFromDraft(OTHER_USER, draft({ accountId: 'other-chk' }))
    expect(other.duplicate).toBe(false)
    expect(txnsOf(env)).toHaveLength(2)
  })
})

describe('estabelecimento e ganchos', () => {
  it('grava o merchantId, atualiza na criação e no desfazer', async () => {
    const env = makeCaptureEnv()
    env.merchants.resolve.mockResolvedValue({ id: 'm1' })
    const hook = vi.fn()
    cleanups.push(registerAfterCreate(hook))
    const result = await env.capture.createFromDraft(USER, cardDraft(2))
    expect(txnsOf(env).every((t) => t.merchantId === 'm1')).toBe(true)
    expect(hook).toHaveBeenCalledWith(result, {
      userId: USER,
      kind: 'EXPENSE',
      merchantId: 'm1',
      transactionIds: result.transactionIds,
    })
    await env.capture.undoCapture(USER, REQUEST_ID)
    expect(env.merchants.refresh.mock.calls).toEqual([
      [USER, 'm1'],
      [USER, 'm1'],
    ])
  })

  it('transferência não consulta o estabelecimento', async () => {
    const env = makeCaptureEnv()
    await env.capture.createFromDraft(USER, transfer())
    expect(env.merchants.resolve).not.toHaveBeenCalled()
  })

  it('falhas no resolve, no gancho e no refresh não impedem nem desfazem', async () => {
    const env = makeCaptureEnv()
    const log = spy()
    env.merchants.resolve.mockRejectedValueOnce(new Error('x'))
    cleanups.push(
      registerAfterCreate(() => {
        throw new Error('segredo')
      }),
    )
    await env.capture.createFromDraft(USER, draft())
    expect(txnsOf(env)[0]!.merchantId).toBeNull()
    expect(JSON.stringify(log.mock.calls)).not.toContain('segredo')

    env.merchants.resolve.mockResolvedValue({ id: 'm1' })
    env.merchants.refresh.mockRejectedValue(new Error('x'))
    await env.capture.createFromDraft(USER, draft({ clientRequestId: OTHER_REQUEST_ID }))
    await env.capture.undoCapture(USER, OTHER_REQUEST_ID)
    expect(txnsOf(env)).toHaveLength(1)
  })
})

describe('previewDraft', () => {
  it('não escreve nada', async () => {
    const env = makeCaptureEnv()
    const transaction = vi.spyOn(env.ledgerRepo, 'withTransaction')
    const preview = await env.capture.previewDraft(USER, cardDraft(10))
    expect(preview.schedule).toHaveLength(10)
    expect(preview.statement?.dueDate).toBe('2026-10-17')
    expect(transaction).not.toHaveBeenCalled()
    expect(env.cardsRepo.statements.size + env.cardsRepo.purchases.size).toBe(0)
  })

  it('usa o ciclo configurado e sinaliza cartão sem configuração', async () => {
    const env = makeCaptureEnv()
    env.settings.value = { mode: 'INCOME_CYCLE', payDay: 15 }
    expect((await env.capture.previewDraft(USER, cardDraft(null))).impactsCycleCash).toBe(false)
    const loose = await env.capture.previewDraft(USER, draft({ accountId: 'loose' }))
    expect(loose.cardNotConfigured).toBe(true)
  })

  it('aplica as mesmas recusas da gravação', async () => {
    const env = makeCaptureEnv()
    expect(await codeOf(env.capture.previewDraft(USER, cardDraft(12, 1)))).toBe(
      'CAPTURE_INSTALLMENT_TOO_SMALL',
    )
    expect(await codeOf(env.capture.previewDraft(USER, draft({ accountId: 'old' })))).toBe(
      'CAPTURE_ACCOUNT_ARCHIVED',
    )
  })
})

describe('getCaptureContext', () => {
  it('traz hoje, contas e categorias ativas e a conta mais recente', async () => {
    const env = makeCaptureEnv()
    expect((await env.capture.getCaptureContext(USER)).defaultAccountId).toBeNull()
    await env.capture.createFromDraft(USER, draft({ accountId: 'sav' }))

    const context = await env.capture.getCaptureContext(USER)
    expect(context).toMatchObject({
      today: '2026-10-05',
      maxInstallments: 24,
      defaultAccountId: 'sav',
    })
    expect(context.accounts.map((a) => a.id)).not.toContain('old')
    expect(context.accounts.map((a) => a.id)).not.toContain('other-chk')
    expect(context.accounts.find((a) => a.id === 'card')).toEqual({
      id: 'card',
      name: 'card',
      type: 'CREDIT_CARD',
      issuerKey: 'emissor',
      cardConfigured: true,
    })
    expect(context.accounts.find((a) => a.id === 'loose')?.cardConfigured).toBe(false)
    expect(context.categories.map((c) => c.id)).toEqual(['food', 'pay'])
  })
})

describe('desfazer captura que confirmou um previsto', () => {
  it('conta o prazo desde a absorção, não desde a criação do previsto', async () => {
    const env = makeCaptureEnv()
    const { transaction: planned } = await env.ledger.createTransaction(env.ctx, {
      accountId: 'chk',
      kind: 'EXPENSE',
      amount: 4290,
      date: noon('2026-10-05'),
      description: 'Compra de teste',
      status: 'PLANNED',
    })
    // O previsto nasceu muito antes da captura.
    env.ledgerRepo.txns.get(planned.id)!.createdAt = noon('2026-08-01')
    env.deps.matchPlanned = async (_userId, id) => {
      await env.ledger.runInTransaction(env.ctx, async (uow) => {
        await uow.deleteTransaction(id)
        await uow.updateTransaction(planned.id, { status: 'CLEARED' })
        await uow.setTransactionLinks(planned.id, { importHash: `alias:capture:${REQUEST_ID}` })
      })
      return {
        status: 'MATCHED',
        applied: true,
        transactionId: planned.id,
        originalTransactionId: id,
        plannedId: planned.id,
        reviewMarked: false,
        candidates: [],
        reason: null,
      }
    }
    await env.capture.createFromDraft(USER, draft())
    env.advance(60_000)

    await env.capture.undoCapture(USER, REQUEST_ID)

    expect(txnsOf(env).map((t) => t.status)).toEqual(['PLANNED'])
  })
})
