import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { parseBrlToCents } from '@/lib/money'
import { USER, day, makeCardsEnv } from '@/server/modules/cards/application/test-helpers'

import {
  advanceBody,
  buildActionsData,
  errorMessage,
  payCheck,
  paymentSources,
  refundBody,
  singleFlight,
  type SourceAccount,
} from './actions-ui'
import {
  AdvanceForm,
  DeletePurchaseForm,
  MoveForm,
  PayForm,
  RefundForm,
} from './_components/action-sheets'
import { ActionMenu } from './_components/card-actions'
import { CardOverviewView } from './_components/cards-view'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }))

const ctx = { userId: USER }
const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node)

const account = (id: string, current: number, extra: Partial<SourceAccount> = {}) => ({
  id,
  name: `sintetico-${id}`,
  type: 'CHECKING',
  isArchived: false,
  overdraftLimit: 0,
  balance: { current },
  ...extra,
})

const accounts = [
  account('menor', 1_000),
  account('pj', 900_000, { type: 'BUSINESS' }),
  account('maior', 50_000, { overdraftLimit: 20_000 }),
  account('cartao', 0, { type: 'CREDIT_CARD' }),
  account('arquivada', 999_999, { isArchived: true }),
]

async function setup() {
  const env = makeCardsEnv()
  const { purchase } = await env.svc.createCardPurchase(ctx, {
    accountId: 'card',
    amount: 90_000,
    installmentCount: 3,
    date: day('2026-10-04'),
    description: 'sintetico-tv',
  })
  const overview = await env.svc.getCardOverview(ctx, 'card')
  const full = await env.cardsRepo.listPurchases(USER, 'card')
  const data = buildActionsData(overview, accounts, full)
  const entry = Object.values(data.entries)[0]!
  return { overview, data, entry, purchaseView: data.purchases[purchase.id]! }
}

describe('view-model das ações', () => {
  it('ordena as contas por saldo, sem cartão nem arquivada e com PJ por último', () => {
    expect(paymentSources(accounts).map((s) => s.id)).toEqual(['maior', 'menor', 'pj'])
  })

  it('avisa e bloqueia o cheque especial', () => {
    const source = { id: 'a', name: 'sintetico-a', current: 30_000, overdraftLimit: 25_000 }
    expect(payCheck(source, 30_000)).toMatchObject({ willUseOverdraft: false, blocked: false })
    expect(payCheck(source, 50_000)).toMatchObject({ usedAfter: 20_000, blocked: false })
    expect(payCheck(source, 60_000)).toMatchObject({ excessAfter: 5_000, blocked: true })
  })

  it('liga lançamento à compra e lista só parcelas futuras', async () => {
    const { data, entry, purchaseView } = await setup()
    expect(entry).toMatchObject({ canMove: true, canRefund: true, purchaseId: purchaseView.id })
    expect(purchaseView.advanceable.map((i) => i.number)).toEqual([2, 3])
    expect(data.statements.map((s) => s.key)).toContain('2026-12')
  })

  it('corpos das rotas', () => {
    expect(refundBody({ amount: 0, date: '2026-10-05', statementKey: '' })).toBeNull()
    expect(refundBody({ amount: 5, date: '2026-10-05', statementKey: '' })).toEqual({
      amount: 5,
      date: '2026-10-05',
    })
    expect(advanceBody({ numbers: [], date: '2026-10-05', discountCents: 0 })).toBeNull()
    expect(advanceBody({ numbers: [3, 2], date: '2026-10-05', discountCents: 150 })).toEqual({
      installmentNumbers: [2, 3],
      date: '2026-10-05',
      discountAmount: 150,
    })
    expect(errorMessage({ status: 0, error: 'x' })).toContain('Confira a fatura')
    expect(errorMessage({ status: 409, error: 'Fatura paga.' })).toBe('Fatura paga.')
  })

  it('desconto digitado em pt-BR; ilegível não monta o pedido', () => {
    const body = (text: string) =>
      advanceBody({ numbers: [2], date: '2026-10-05', discountCents: parseBrlToCents(text) })
    expect(body('1.250,00')).toMatchObject({ discountAmount: 125_000 })
    expect(body('1.250')).toMatchObject({ discountAmount: 125_000 })
    expect(body('1,505')).toBeNull()
  })

  it('duplo toque dispara uma vez só', async () => {
    const run = singleFlight()
    let release = () => {}
    const task = vi.fn(() => new Promise<void>((resolve) => (release = resolve)))
    const first = run(task)
    expect(await run(task)).toBe(false)
    release()
    expect(await first).toBe(true)
    expect(task).toHaveBeenCalledTimes(1)
  })
})

describe('sheets (SSR)', () => {
  const onDone = () => {}
  const failed = { busy: false, error: 'sintetico-erro' }
  const sending = { busy: true, error: null }

  it('estado inicial, erro e envio de cada formulário', async () => {
    const { data, entry, purchaseView } = await setup()
    const statement = data.statements.find((s) => s.open > 0)!
    const forms = [
      { form: PayForm, props: { data, statement }, label: 'Pagar fatura' },
      { form: MoveForm, props: { data, entry }, label: 'Mover' },
      { form: RefundForm, props: { data, entry }, label: 'Estornar' },
      { form: AdvanceForm, props: { data, purchase: purchaseView }, label: 'Antecipar parcelas' },
      { form: DeletePurchaseForm, props: { purchase: purchaseView }, label: 'Excluir compra' },
    ]
    for (const { form, props, label } of forms) {
      const render = (initialState?: typeof failed | typeof sending) =>
        html(createElement(form as never, { ...props, onDone, initialState }))
      expect(render()).toContain(label)
      expect(render()).not.toContain('role="alert"')
      expect(render()).not.toContain('aria-busy="true"')
      expect(render(failed)).toContain('sintetico-erro')
      expect(render(sending)).toContain('aria-busy="true"')
    }
  })

  it('pagar pré-seleciona a conta de maior saldo e só mostra o erro depois da escolha', async () => {
    const { data, overview } = await setup()
    const statement = data.statements.find((s) => s.key === overview.current.statementKey)!
    const ok = html(createElement(PayForm, { data, statement, onDone }))
    expect(ok).toContain('value="maior" selected=""')
    expect(ok).not.toContain('Saldo insuficiente')
    // Só a conta PJ cobre: ela é a escolhida.
    const pj = html(
      createElement(PayForm, { data, statement: { ...statement, open: 99_000 }, onDone }),
    )
    expect(pj).toContain('value="pj" selected=""')
    const big = { data, statement: { ...statement, open: 2_000_000 }, onDone }
    const blocked = html(createElement(PayForm, big))
    expect(blocked).not.toContain('Saldo insuficiente')
    expect(html(createElement(PayForm, { ...big, initialChosen: true }))).toContain(
      'Saldo insuficiente',
    )
    expect(blocked).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Pagar fatura/)
  })

  it('menu do lançamento e botões na tela', async () => {
    const { data, entry, overview } = await setup()
    const menu = html(
      createElement(ActionMenu, {
        data,
        target: { type: 'entry', id: entry.id },
        onPick: () => {},
      }),
    )
    for (const text of ['Mover para outra fatura', 'Estornar', 'Antecipar', 'Excluir compra']) {
      expect(menu).toContain(text)
    }
    const view = html(createElement(CardOverviewView, { overview, actions: data }))
    expect(view).toContain('Pagar fatura')
    expect(html(createElement(CardOverviewView, { overview }))).not.toContain('Pagar fatura')
  })
})
