import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { DEFAULT_PREFERENCES } from '@/components/fc/privacy/preferences'
import { PrivacyProvider } from '@/components/fc/privacy/privacy-provider'
import type { TxnLine } from '@/server/modules/reports'

import { TxnRow } from './txn-row'

const line = (over: Partial<TxnLine>): TxnLine => ({
  id: 'l',
  date: '2030-01-10',
  description: 'sintetico-loja',
  amount: -5000,
  category: 'Mercado',
  colorKey: null,
  icon: null,
  account: 'sintetico-conta',
  status: 'CLEARED',
  ...over,
})

const render = (over: Partial<TxnLine>, hidden = false) =>
  renderToStaticMarkup(
    createElement(
      PrivacyProvider,
      { initial: { ...DEFAULT_PREFERENCES, hidden } } as never,
      createElement(TxnRow, { line: line(over) }),
    ),
  )

describe('TxnRow: selos de estorno (FC2-EX-22)', () => {
  it('estornado em parte não risca o valor nem o chama de estornado', () => {
    const html = render({
      refundStatus: { situation: 'estornado-em-parte', returnedCents: 2000, remainingCents: 3000 },
    })
    expect(html).not.toContain('line-through')
    expect(html).not.toContain('Valor estornado')
    expect(html).toContain('Valor do gasto:')
    expect(html).toContain('voltou')
    expect(html).toContain('ficou')
  })

  it('estorno e reembolso têm texto, ícone e cor própria, nunca a da renda', () => {
    for (const [role, label] of [
      ['estorno', 'Estorno'],
      ['reembolso', 'Reembolso'],
    ] as const) {
      const html = render({ amount: 5000, role, refund: true, income: false })
      expect(html).toContain(label)
      expect(html).toContain('lucide-undo-2')
      expect(html).toContain('data-tone="info"')
      expect(html).not.toContain('text-fc-in ')
      expect(html).not.toContain('data-tone="in"')
    }
  })

  it('reembolso com sobra diz quanto falta ligar, sem valor no modo privacidade', () => {
    const open = {
      amount: 55_000,
      role: 'reembolso' as const,
      refund: true,
      missingCents: 13_850,
    }
    expect(render(open)).toContain('falta ligar')
    expect(render(open)).toContain('138,50')
    expect(render(open, true)).toContain('falta ligar')
    expect(render(open, true)).not.toContain('138,50')
    expect(render({ ...open, missingCents: undefined })).not.toContain('falta ligar')
  })

  it('renda comum não ganha selo', () => {
    const html = render({ amount: 100_000, income: true, refund: false, role: null })
    expect(html).not.toContain('refund-tag')
    expect(html).toContain('data-tone="in"')
  })

  it('gasto estornado: selo e valor riscado com texto para leitor de tela', () => {
    const html = render({
      refundStatus: { situation: 'estornado', returnedCents: 5000, remainingCents: 0 },
    })
    expect(html).toContain('>Estornado<')
    expect(html).toContain('line-through')
    expect(html).toContain('Valor estornado:')
    expect(html).not.toContain('voltou')
  })

  it('estornado em parte mostra quanto voltou e quanto ficou', () => {
    const html = render({
      refundStatus: { situation: 'estornado-em-parte', returnedCents: 1234, remainingCents: 3766 },
    })
    expect(html).toContain('Estornado em parte')
    expect(html).toContain('voltou')
    expect(html).toContain('12,34')
    expect(html).toContain('37,66')
  })
})

describe('TxnRow: privacidade', () => {
  it('mascara também o que voltou e o que ficou', () => {
    const html = render(
      {
        refundStatus: {
          situation: 'estornado-em-parte',
          returnedCents: 1234,
          remainingCents: 3766,
        },
      },
      true,
    )
    expect(html).not.toContain('12,34')
    expect(html).not.toContain('37,66')
    expect(html).toContain('Estornado em parte')
  })
})
