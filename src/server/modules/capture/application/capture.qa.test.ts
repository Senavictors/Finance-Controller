/** Cenários de revisão de QA (FC2-F2-03). Dados sintéticos. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OTHER_USER, REQUEST_ID, USER, draft, makeCaptureEnv, noon } from './test-helpers'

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
const card = (count: number | null, amountCents = 12_000, accountId = 'card') =>
  draft({ accountId, amountCents, installments: count ? { count } : null })
const transfer = () => draft({ kind: 'TRANSFER', toAccountId: 'sav', amountCents: 10_000 })

afterEach(() => {
  vi.restoreAllMocks()
})

describe('QA: fuso de negócio', () => {
  // 01:00Z de 06/10 ainda é 22:00 de 05/10 em São Paulo.
  const lateNight = new Date('2026-10-06T01:00:00.000Z')

  it('às 22h de Brasília o dia de hoje nasce CLEARED e o de amanhã PLANNED', async () => {
    const env = makeCaptureEnv()
    env.deps.clock = () => lateNight
    const today = await env.capture.createFromDraft(USER, draft())
    const tomorrow = await env.capture.createFromDraft(
      USER,
      draft({ clientRequestId: crypto.randomUUID(), date: noon('2026-10-06') }),
    )
    expect([today.status, tomorrow.status]).toEqual(['CLEARED', 'PLANNED'])
    expect((await env.capture.getCaptureContext(USER)).today).toBe('2026-10-05')
    expect((await env.capture.previewDraft(USER, draft({ date: noon('2026-10-06') }))).status).toBe(
      'PLANNED',
    )
  })
})

describe('QA: preview e gravação concordam', () => {
  it.each([
    ['card', '2026-01-29', 3],
    ['card', '2026-01-31', 4],
    ['card2', '2026-12-31', 3],
    ['card2', '2026-10-25', 2],
    ['card2', '2026-10-26', 2],
  ])('%s, compra em %s, %ix', async (accountId, date, count) => {
    const env = makeCaptureEnv()
    const input = { ...card(count, 10_001, accountId), date: noon(date) }
    const preview = await env.capture.previewDraft(USER, input)
    const created = await env.capture.createFromDraft(USER, input)
    const rows = created.transactionIds.map((id) => env.ledgerRepo.txns.get(id)!)
    expect(rows.map((t) => [t.statementKey, -t.amount, t.date.toISOString().slice(0, 10)])).toEqual(
      preview.schedule.map((s) => [s.statementKey, s.amountCents, s.date]),
    )
    expect(rows.reduce((sum, t) => sum + t.amount, 0)).toBe(-10_001)
    expect(created.statement?.dueDate).toBe(preview.statement?.dueDate)
    expect(created.statement?.closingDate).toBe(preview.statement?.closingDate)
    expect(created.impactsCycleCash).toBe(preview.impactsCycleCash)
    env.expectConsistent()
  })

  it.each([
    ['conta', draft()],
    ['transferência', transfer()],
  ])('preview de %s não abre transação', async (_n, input) => {
    const env = makeCaptureEnv()
    const write = vi.spyOn(env.ledgerRepo, 'withTransaction')
    await env.capture.previewDraft(USER, input)
    expect(write).not.toHaveBeenCalled()
  })
})

describe('QA: idempotência', () => {
  it('três requisições simultâneas no cartão deixam uma compra só', async () => {
    const env = makeCaptureEnv()
    const results = await Promise.all(
      [1, 2, 3].map(() => env.capture.createFromDraft(USER, card(4))),
    )
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1)
    expect(new Set(results.map((r) => r.transactionIds.join())).size).toBe(1)
    expect(new Set(results.map((r) => r.purchaseId)).size).toBe(1)
    expect(env.cardsRepo.purchases.size).toBe(1)
    expect(txnsOf(env)).toHaveLength(4)
    env.expectConsistent()
  })

  it('reenvio com corpo diferente devolve o original sem escrever', async () => {
    const env = makeCaptureEnv()
    const first = await env.capture.createFromDraft(USER, draft())
    const again = await env.capture.createFromDraft(
      USER,
      draft({ amountCents: 999, accountId: 'sav' }),
    )
    expect(again).toEqual({ ...first, duplicate: true })
    expect(env.cleared('chk')).toBe(-4290)
    expect(env.cleared('sav')).toBe(0)
  })

  it('o mesmo identificador no cartão de outro usuário não interfere', async () => {
    const env = makeCaptureEnv()
    const mine = await env.capture.createFromDraft(USER, card(2))
    const theirs = await env.capture.createFromDraft(OTHER_USER, card(2, 12_000, 'other-card'))
    expect(theirs.duplicate).toBe(false)
    await env.capture.undoCapture(OTHER_USER, REQUEST_ID)
    expect(txnsOf(env).map((t) => t.id)).toEqual(mine.transactionIds)
    env.expectConsistent()
  })
})

describe('QA: desfazer', () => {
  it('cartão com tags (SYSTEM) continua desfazível', async () => {
    const env = makeCaptureEnv()
    await env.capture.createFromDraft(USER, { ...card(3), tags: ['viagem'] })
    await env.capture.undoCapture(USER, REQUEST_ID)
    expect(txnsOf(env)).toHaveLength(0)
    expect(env.cardsRepo.purchases.size).toBe(0)
    env.expectConsistent()
  })

  it.each([
    ['conta', draft()],
    ['transferência', transfer()],
    ['cartão', card(3)],
  ])('%s: os saldos voltam exatamente ao que eram', async (_n, input) => {
    const env = makeCaptureEnv()
    await env.fund('chk', 77_701)
    await env.fund('sav', 33)
    const snapshot = () =>
      ['chk', 'sav', 'card'].map((id) => {
        const row = env.ledgerRepo.balances.get(id)
        return [row?.balanceCleared ?? 0, row?.balancePending ?? 0, row?.balancePlanned ?? 0]
      })
    const before = snapshot()
    await env.capture.createFromDraft(USER, input)
    await env.capture.undoCapture(USER, REQUEST_ID)
    expect(snapshot()).toEqual(before)
    env.expectConsistent()
  })

  it('recusa parcela movida de fatura pelo usuário', async () => {
    const env = makeCaptureEnv()
    const created = await env.capture.createFromDraft(USER, card(null))
    await env.svc.moveTransactionToStatement(env.ctx, {
      transactionId: created.transactionIds[0]!,
      targetStatementKey: '2026-11',
    })
    expect(await codeOf(env.capture.undoCapture(USER, REQUEST_ID))).toBe('CAPTURE_UNDO_NOT_ALLOWED')
    expect(txnsOf(env)).toHaveLength(1)
  })

  it('recusa compra com estorno, sem apagar nada', async () => {
    const env = makeCaptureEnv()
    const created = await env.capture.createFromDraft(USER, card(null))
    await env.svc.refundCardTransaction(env.ctx, {
      originalTransactionId: created.transactionIds[0]!,
      amount: 100,
      date: noon('2026-10-05'),
    })
    expect(await codeOf(env.capture.undoCapture(USER, REQUEST_ID))).toBe('PURCHASE_HAS_REFUNDS')
    expect(txnsOf(env)).toHaveLength(2)
  })

  it('recusa quando só a perna de entrada foi conciliada', async () => {
    const env = makeCaptureEnv()
    const created = await env.capture.createFromDraft(USER, transfer())
    await env.ledger.changeTransactionStatus(env.ctx, created.transactionIds[1]!, 'RECONCILED')
    expect(await codeOf(env.capture.undoCapture(USER, REQUEST_ID))).toBe('CAPTURE_UNDO_NOT_ALLOWED')
    expect(txnsOf(env)).toHaveLength(2)
  })
})

describe('QA: validação e privacidade', () => {
  it.each([
    ['LEDGER_AMOUNT_OUT_OF_RANGE', { amountCents: Number.MAX_SAFE_INTEGER }],
    ['LEDGER_INVALID_INPUT', { description: '   ' }],
    ['LEDGER_AMOUNT_OUT_OF_RANGE', { amountCents: 10.5 }],
  ])('chamada direta (bot/MCP): %s', async (code, overrides) => {
    const env = makeCaptureEnv()
    expect(await codeOf(env.capture.createFromDraft(USER, draft(overrides)))).toBe(code)
    expect(txnsOf(env)).toHaveLength(0)
  })

  it('logs de falha não levam texto, descrição nem valor', async () => {
    const env = makeCaptureEnv()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const leak = new Error('MARCADOR-SENSIVEL 123456')
    env.merchants.resolve.mockRejectedValueOnce(leak)
    vi.spyOn(env.deps.ledger, 'updateTransaction').mockRejectedValueOnce(leak)
    await env.capture.createFromDraft(USER, {
      ...card(2),
      description: 'MARCADOR-SENSIVEL',
      tags: ['x'],
    })
    expect(log).toHaveBeenCalledTimes(2)
    const written = log.mock.calls.flat().map(String).join(' ')
    expect(written).not.toContain('MARCADOR-SENSIVEL')
    expect(written).not.toContain('12000')
  })
})
