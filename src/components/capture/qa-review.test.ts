/**
 * Revisão de QA da FC2-F2-04: o corpo do POST passa pelo schema real da API e bate com os
 * chips visíveis. Dados sintéticos.
 */
import { describe, expect, it } from 'vitest'

import { formatAmountText } from '@/components/fc/lib/amount'
import { createFromDraftSchema, previewDraftSchema } from '@/server/modules/capture/http/schemas'

import {
  captureReducer,
  dateLabel,
  deriveView,
  initialState,
  resolveRequest,
  setInstallments,
  TYPE_LABELS,
  type CaptureContext,
  type CaptureState,
  type CaptureView,
  type Locks,
} from './capture-state'

const account = (id: string, name: string, type = 'CHECKING') => ({
  id,
  name,
  type,
  issuerKey: null,
  cardConfigured: type === 'CREDIT_CARD',
})

const category = (id: string, name: string, type: 'INCOME' | 'EXPENSE' = 'EXPENSE') => ({
  id,
  name,
  type,
  icon: null,
  colorKey: null,
  parentId: null,
})

const context: CaptureContext = {
  today: '2026-03-01',
  maxInstallments: 24,
  accounts: [
    account('nu', 'Nubank'),
    account('mp', 'Mercado Pago'),
    account('card', 'Roxo', 'CREDIT_CARD'),
  ],
  categories: [category('food', 'Mercado'), category('pay', 'Salário', 'INCOME')],
  defaultAccountId: 'mp',
}

const view = (text: string, locks: Locks = {}): CaptureView =>
  deriveView({ ...initialState, text, locks }, context, [])

const post = (result: CaptureView) =>
  createFromDraftSchema.safeParse({ ...result.body, clientRequestId: crypto.randomUUID() })

const chipLabel = (result: CaptureView, key: string) =>
  result.chips.find((chip) => chip.key === key)?.label
const accountName = (id: string) => context.accounts.find((item) => item.id === id)!.name

/** Cada campo do corpo é o que o chip correspondente mostra. */
function expectBodyMatchesChips(result: CaptureView) {
  const body = result.body!
  const type = body.isRefund ? 'REFUND' : body.kind
  expect(chipLabel(result, 'type')).toBe(TYPE_LABELS[type])
  expect(chipLabel(result, 'amount')).toBe(formatAmountText(body.amountCents))
  expect(chipLabel(result, 'account')).toBe(accountName(body.accountId))
  expect(chipLabel(result, 'date')).toBe(dateLabel(body.date, context.today))
  expect(chipLabel(result, 'toAccount')).toBe(
    body.toAccountId ? `Para ${accountName(body.toAccountId)}` : undefined,
  )
  const shownCategory = context.categories.find((item) => item.id === body.categoryId)?.name
  expect(chipLabel(result, 'category')).toBe(
    body.kind === 'TRANSFER' ? undefined : (shownCategory ?? 'Sem categoria'),
  )
  if (body.installments) {
    expect(chipLabel(result, 'installments')).toBe(`${body.installments.count}x`)
  }
  expect(result.chips.filter((chip) => chip.field === 'Tag').map((chip) => chip.label)).toEqual(
    body.tags.map((tag) => `#${tag}`),
  )
}

describe('fluxo de referência', () => {
  it('mercado 45,90 nubank ontem (virada de mês)', () => {
    const result = view('mercado 45,90 nubank ontem')
    expect(result.canSave).toBe(true)
    expect(chipLabel(result, 'date')).toBe('Ontem')
    expect(result.body).toMatchObject({
      kind: 'EXPENSE',
      isRefund: false,
      amountCents: 4590,
      accountId: 'nu',
      date: '2026-02-28',
      description: 'mercado',
      installments: null,
    })
    expect(post(result).success).toBe(true)
  })
})

describe('corpo do POST contra o schema da API', () => {
  it.each([
    ['despesa', 'padaria 12,30 nubank #casa'],
    ['entrada', 'salario 3000 nubank'],
    ['estorno', 'estorno 10 loja nubank'],
    ['transferência sem descrição', 'transf 500 nubank para mercado pago'],
    ['cartão à vista', 'loja 100 roxo'],
    ['cartão parcelado', 'tv 2400 10x roxo'],
    ['parcela declarada', 'tv 10x de 240 roxo'],
    ['descrição longa', `${'a'.repeat(300)} 10 nubank`],
  ])('%s', (_name, text) => {
    const result = view(text)
    const parsed = post(result)
    expect(parsed.error).toBeUndefined()
    expectBodyMatchesChips(result)
  })

  it('preview de cartão passa pelo schema', () => {
    const result = view('tv 2400 10x roxo')
    expect(previewDraftSchema.safeParse(result.preview).success).toBe(true)
  })

  it('toda combinação de texto e travas gera corpo válido e igual aos chips', () => {
    const texts = [
      'loja 45,90 nubank ontem',
      'tv 2400 10x roxo',
      'transf 500 nubank para mercado pago',
      'salario 100 #x',
      'loja 9 10x nubank',
    ]
    const locks: Locks[] = [
      {},
      { type: 'INCOME' },
      { type: 'REFUND' },
      { type: 'TRANSFER' },
      { type: 'EXPENSE', toAccountId: 'nu' },
      { categoryId: 'food' },
      { categoryId: 'pay' },
      { categoryId: null },
      { accountId: 'nu' },
      { accountId: 'card' },
      { accountId: 'removida', categoryId: 'removida', toAccountId: 'removida' },
      { toAccountId: 'mp' },
      { amountCents: 777, date: '2026-01-15' },
    ]
    let saved = 0
    for (const text of texts) {
      for (const first of locks) {
        for (const second of locks) {
          const result = view(text, { ...first, ...second })
          if (!result.body) continue
          saved++
          expect(post(result).error).toBeUndefined()
          expectBodyMatchesChips(result)
          if (result.body.installments) expect(result.body.accountId).toBe('card')
          if (result.body.kind !== 'TRANSFER') expect(result.body.toAccountId).toBeNull()
        }
      }
    }
    expect(saved).toBeGreaterThan(100)
  })
})

describe('idempotência entre lançamentos', () => {
  it('"Salvar e outro": o lançamento idêntico seguinte ganha id novo', () => {
    const createId = () => crypto.randomUUID()
    let state: CaptureState = { ...initialState, text: 'loja 10 nubank' }
    const first = deriveView(state, context, [])
    const request = resolveRequest(state.request, first.signature!, createId)
    state = captureReducer(state, { type: 'request', request })
    state = captureReducer(state, {
      type: 'saved',
      keep: true,
      accountId: first.body!.accountId,
      date: first.body!.date,
    })
    state = captureReducer(state, { type: 'text', text: 'loja 10 nubank' })

    const second = deriveView(state, context, [])
    expect(state.request).toBeNull()
    expect(resolveRequest(state.request, second.signature!, createId).id).not.toBe(request.id)
  })
})

describe('presets de parcelas preservam o resto do rascunho', () => {
  it.each([
    'tv 2400 roxo ontem #casa',
    'tv 10x de 240 roxo ontem #casa',
    '2400 em 3x tv roxo ontem #casa',
  ])('%s', (text) => {
    const before = view(text)
    for (const count of [1, 2, 3, 6, 10, 12]) {
      const after = view(setInstallments(text, count, context))
      expect(after.body).toMatchObject({
        amountCents: before.body!.amountCents,
        accountId: 'card',
        date: before.body!.date,
        description: 'tv',
        tags: ['casa'],
        installments: count === 1 ? null : { count },
      })
    }
  })
})
