import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { AmountText } from '../amount-text'
import { HIDDEN_MONEY } from '../privacy/mask'
import { formatAmountText } from './amount'
import { estimateAmountEm } from './amount-fit'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
const tokens = read('src/styles/tokens.css')
const css = read('src/components/fc/fc.css')
const px = (name: string) => Number(new RegExp(`${name}:\\s*(\\d+)px`).exec(tokens)?.[1])
const MIN = px('--fc-hero-size-min')
const MAX = px('--fc-hero-size-max')

/** `--fc-hero-bleed` lido do fc.css, resolvido pelo token de espaço. */
const bleedFor = (padding: 'md' | 'lg') => {
  const rule = `\\[data-padding='${padding}'\\]\\s*\\{\\s*--fc-hero-bleed:\\s*var\\((--fc-space-\\d+)\\)`
  return px(new RegExp(rule).exec(css)?.[1] as string)
}

/** Cards a 390 px: largura dentro do padding e o padding lateral. */
const CARDS_390 = { lg: { content: 304, pad: 24 }, md: { content: 320, pad: 16 } } as const

/** O mesmo `clamp()` de `.fc-hero-amount` em fc.css: `content` é a largura dentro do padding. */
const fontSize = (content: number, bleed: number, text: string) => {
  const em = estimateAmountEm(text)
  if (content + bleed + 1 > MAX * em) return MAX
  return Math.min(MAX, Math.max(MIN, (content - 4) / em))
}

/** Larguras medidas no Chromium com Geist 700, em `em`, sem o `letter-spacing`. */
const MEASURED = [
  { cents: -999999, showSign: false, em: 6.3 },
  { cents: 99999999, showSign: true, em: 7.725 },
  { cents: -99_999_999_999, showSign: false, em: 9.716 },
]
/**
 * Card `lg` (o mais apertado das quatro telas): viewport − 2×18 (gutter) − 2×24 (padding)
 * − 2 (borda).
 */
const CONTENT_WIDTHS = [320, 360, 390, 430].map((viewport) => viewport - 86)

describe('ajuste do valor em destaque (FC2-EX-26)', () => {
  it('CA-01: os três valores cabem em uma linha de 320 a 430 px', () => {
    for (const { cents, showSign, em } of MEASURED) {
      const text = formatAmountText(cents, { showSign })
      for (const width of CONTENT_WIDTHS) {
        const size = fontSize(width, bleedFor('lg'), text)
        const real = (em - 0.035 * text.length) * size
        // Encolhido, fica dentro do padding; no tamanho máximo, pode usar o respiro.
        const spill = size === MAX ? bleedFor('lg') : 0
        expect(real, `${text} em ${width}px`).toBeLessThanOrEqual(width + spill)
        expect(size).toBeGreaterThan(MIN)
      }
    }
  })

  it('CA-02: a 390 px, até -R$ 9.999,99 mantém o tamanho máximo', () => {
    for (const cents of [0, 99999, -99999, 999999, -999999]) {
      expect(fontSize(304, bleedFor('lg'), formatAmountText(cents))).toBe(MAX)
      expect(fontSize(320, bleedFor('md'), formatAmountText(cents))).toBe(MAX)
    }
  })

  it('CA-02: a 390 px, o que já cabia inteiro em 54 px continua em 54 px', () => {
    // Larguras medidas (Chromium, Geist 700) em `em`, sem o `letter-spacing`.
    const values = [
      { cents: -999999, showSign: false, em: 6.3 },
      { cents: 999999, showSign: true, em: 6.453 },
      { cents: -9999999, showSign: false, em: 6.935 },
      { cents: 9999999, showSign: false, em: 6.518 },
    ]
    let fitted = 0
    for (const padding of ['lg', 'md'] as const) {
      const { content, pad } = CARDS_390[padding]
      for (const { cents, showSign, em } of values) {
        const text = formatAmountText(cents, { showSign })
        // Antes: 54 px sem quebra, inteiro enquanto não passasse da borda do card.
        if ((em - 0.035 * text.length) * MAX > content + pad) continue
        fitted += 1
        expect(fontSize(content, bleedFor(padding), text), `${text} no ${padding}`).toBe(MAX)
      }
    }
    // lg: os dois primeiros; md: -R$ 9.999,99, +R$ 9.999,99 e R$ 99.999,99.
    expect(fitted).toBe(5)
  })

  it('o respiro usado nunca passa do padding do card', () => {
    for (const padding of ['lg', 'md'] as const) {
      expect(bleedFor(padding)).toBeGreaterThan(0)
      expect(bleedFor(padding)).toBeLessThanOrEqual(CARDS_390[padding].pad)
    }
  })

  it('o teto é o tamanho de --fc-text-hero', () => {
    expect(tokens).toContain(`--fc-text-hero: 700 ${MAX}px/1`)
  })

  it('SSR: só o hero ganha o ajuste, calculado pelo texto exibido', () => {
    const hero = renderToStaticMarkup(createElement(AmountText, { cents: -999999, size: 'hero' }))
    expect(hero).toContain('fc-hero-amount')
    expect(hero).toContain(`--fc-fit-em:${estimateAmountEm(formatAmountText(-999999))}`)
    const row = renderToStaticMarkup(createElement(AmountText, { cents: -999999 }))
    expect(row).not.toContain('fc-hero-amount')
    expect(row).toContain('whitespace-nowrap')
  })

  it('CA-03: oculto, o ajuste não depende do valor', () => {
    const render = (cents: number) =>
      renderToStaticMarkup(createElement(AmountText, { cents, size: 'hero', hidden: true }))
    expect(render(-99_999_999_999)).toContain(`--fc-fit-em:${estimateAmountEm(HIDDEN_MONEY)}`)
    expect(render(-99_999_999_999).replace(/data-tone="[^"]*"|class="[^"]*"/g, '')).toBe(
      render(-100).replace(/data-tone="[^"]*"|class="[^"]*"/g, ''),
    )
  })
})
