import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { CaptureChips } from './capture-chips'
import type { ChipModel } from './capture-state'
import { StatementHint } from './statement-hint'

const NBSP = String.fromCharCode(160)
const render = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node)
const noop = () => {}

const chip = (
  model: Partial<ChipModel> & Pick<ChipModel, 'key' | 'field' | 'label'>,
): ChipModel => ({
  picker: null,
  lockKey: null,
  missing: false,
  locked: false,
  ...model,
})

describe('CaptureChips (SSR)', () => {
  const html = render(
    createElement(CaptureChips, {
      onPick: noop,
      onUnlock: noop,
      chips: [
        chip({ key: 'amount', field: 'Valor', label: 'Valor?', picker: 'amount', missing: true }),
        chip({
          key: 'account',
          field: 'Conta',
          label: 'Nubank',
          picker: 'account',
          lockKey: 'accountId',
          locked: true,
        }),
        chip({ key: 'tag:casa', field: 'Tag', label: '#casa' }),
      ],
    }),
  )

  it('região viva, rótulos acessíveis e destaque no campo faltando', () => {
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('aria-label="Valor: Valor?. Trocar"')
    expect(html).toContain('border-dashed')
  })

  it('campo travado fica selecionado e ganha o "x"; tag não é botão', () => {
    expect(html).toContain('data-selected="true"')
    expect(html).toContain('aria-label="Destravar conta"')
    expect(html.match(/<button/g)).toHaveLength(3)
  })
})

describe('StatementHint (SSR)', () => {
  const preview = {
    status: 'CLEARED' as const,
    statement: {
      key: '2026-04',
      closingDate: '2026-03-28',
      dueDate: '2026-04-05',
      isCurrent: true,
      daysUntilDue: 26,
    },
    schedule: [1, 2].map((n) => ({
      n,
      amountCents: 2400,
      date: '2026-03-10',
      statementKey: '2026-04',
      dueDate: '2026-04-05',
    })),
    impactsCycleCash: false,
    cardNotConfigured: false,
  }

  it('fatura, parcela e efeito no caixa', () => {
    const html = render(createElement(StatementHint, { preview, cardNotConfigured: false }))
    expect(html).toContain(`2x de R$${NBSP}24,00`)
    expect(html).toContain('Entra na fatura de 05/04 · vence em 26 dias')
    expect(html).toContain('Não pesa no caixa deste ciclo')
  })

  it('cartão sem configuração orienta o dono', () => {
    const html = render(createElement(StatementHint, { preview: null, cardNotConfigured: true }))
    expect(html).toContain('Configure fechamento e vencimento do cartão em Mais &gt; Contas')
  })

  it('sem preview não mostra nada', () => {
    expect(render(createElement(StatementHint, { preview: null, cardNotConfigured: false }))).toBe(
      '',
    )
  })
})
