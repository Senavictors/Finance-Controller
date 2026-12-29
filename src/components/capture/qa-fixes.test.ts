import { describe, expect, it } from 'vitest'

import { deriveView, initialState, MAX_AMOUNT_CENTS, type CaptureContext } from './capture-state'
import { withToday } from './use-capture-draft'

const TODAY = '2026-03-10'

const account = (id: string, name: string, type = 'CHECKING') => ({
  id,
  name,
  type,
  issuerKey: null,
  cardConfigured: type === 'CREDIT_CARD',
})

const base: CaptureContext = {
  today: TODAY,
  maxInstallments: 24,
  accounts: [account('nu', 'Nubank'), account('card', 'Roxo', 'CREDIT_CARD')],
  categories: [],
  defaultAccountId: 'card',
}

const view = (text: string, locks = {}, context = base) =>
  deriveView({ ...initialState, text, locks }, context, [])

describe('achados da revisão de QA (FC2-F2-04)', () => {
  it('cartão como última conta usada não é sugerido para entrada', () => {
    const result = view('salario 3000')
    expect(result.missing).toContain('account')
    expect(result.canSave).toBe(false)
  })

  it('cartão como última conta usada não é sugerido como origem de transferência', () => {
    const result = view('transf 500 para nubank')
    expect(result.missing).toContain('account')
    expect(result.body).toBeNull()
  })

  it('cartão como última conta usada continua valendo para despesa', () => {
    const result = view('uber 18')
    expect(result.body).toMatchObject({ accountId: 'card', kind: 'EXPENSE' })
  })

  it('cartão citado no texto é respeitado mesmo em entrada (a API recusa com mensagem)', () => {
    expect(view('salario 3000 roxo').body).toMatchObject({ accountId: 'card' })
  })

  it('valor travado diferente do texto gera aviso', () => {
    const result = view('uber 20 nubank', { amountCents: 5000 })
    expect(result.body).toMatchObject({ amountCents: 5000 })
    expect(result.warnings.some((w) => w.includes('valor está travado'))).toBe(true)
  })

  it('valor travado igual ao do texto não avisa', () => {
    const result = view('uber 50 nubank', { amountCents: 5000 })
    expect(result.warnings.some((w) => w.includes('travado'))).toBe(false)
  })

  it('valor acima do teto da API bloqueia o salvar com aviso em português', () => {
    const result = view('loja 21000000 nubank')
    expect(result.canSave).toBe(false)
    expect(result.body).toBeNull()
    expect(result.warnings).toContain('Valor máximo: R$ 20.000.000,00. Confira o número.')
  })

  it('valor no teto ainda é aceito', () => {
    const result = view('loja x nubank', { amountCents: MAX_AMOUNT_CENTS })
    expect(result.canSave).toBe(true)
  })

  it('contexto em cache da véspera passa a usar o dia atual', () => {
    const fresh = withToday(base, '2026-03-11')
    expect(fresh.today).toBe('2026-03-11')
    expect(view('uber 18 nubank', {}, fresh).body).toMatchObject({ date: '2026-03-11' })
    expect(view('uber 18 nubank ontem', {}, fresh).body).toMatchObject({ date: '2026-03-10' })
    expect(withToday(base, TODAY)).toBe(base)
  })
})
