import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { shortDay } from '@/lib/period'

import type { RefundLinkDto } from '@/server/modules/ledger/http/refund-route'

import { RefundPanelView } from './refund-panel'

const base: RefundLinkDto = {
  role: null,
  refundOf: null,
  refunds: [],
  situation: null,
  returnedCents: 0,
  remainingCents: 5000,
}
const line = {
  id: 'x',
  date: '2030-01-10',
  amount: 2000,
  description: 'sintetico-loja',
  accountName: 'sintetico-conta',
}
const nothing = () => {}

const render = (links: Partial<RefundLinkDto>) =>
  renderToStaticMarkup(
    createElement(RefundPanelView, {
      links: { ...base, ...links },
      picking: false,
      search: '',
      busy: false,
      error: null,
      onSearch: nothing,
      onPick: nothing,
      onCancelPick: nothing,
      onLink: nothing,
      onUnlink: nothing,
      onOpenTxn: nothing,
    }),
  )

describe('detalhe: vínculos de estorno (FC2-EX-22)', () => {
  it('lançamento comum não mostra nada', () => {
    expect(render({})).toBe('')
  })

  it('gasto lista os estornos; estorno mostra o gasto original; sem vínculo, só o selo', () => {
    const expense = render({
      refunds: [{ ...line, role: 'estorno' }],
      situation: 'estornado-em-parte',
      returnedCents: 2000,
      remainingCents: 3000,
    })
    expect(expense).toContain('Estornado em parte')
    expect(expense).toContain(shortDay('2030-01-10'))

    const linked = render({ role: 'estorno', refundOf: { ...line, amount: -5000 } })
    expect(linked).toContain('Gasto original')
    expect(linked).toContain('Desvincular')

    const alone = render({ role: 'estorno' })
    expect(alone).toContain('>Estorno<')
    expect(alone).toContain('Vincular a um gasto')
    expect(alone).not.toContain('Gasto original')
  })
})
