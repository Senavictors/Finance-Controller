import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const tokens = readFileSync(join(process.cwd(), 'src/styles/tokens.css'), 'utf8')

type Rgba = [number, number, number, number]

function color(name: string): Rgba {
  const value = tokens.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1] ?? ''
  if (value.startsWith('#')) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16))
    return [r!, g!, b!, 1]
  }
  const parts = value.match(/[\d.]+/g)?.map(Number)
  if (parts?.length !== 4) throw new Error(`token sem cor legível: ${name}`)
  return parts as Rgba
}

const over = ([r, g, b, a]: Rgba, [br, bg, bb]: Rgba): Rgba => [
  r * a + br * (1 - a),
  g * a + bg * (1 - a),
  b * a + bb * (1 - a),
  1,
]

function luminance([r, g, b]: Rgba): number {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const c = channel / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

/** Superfícies translúcidas são compostas sobre a base opaca mais clara e a mais escura. */
const BASES = ['--fc-void', '--fc-ink', '--fc-ink-raised']
const LAYERS = ['--fc-glass', '--fc-glass-strong', '--fc-glass-bar', '--fc-glass-sheet']
const surfaces = BASES.flatMap((base) => {
  const solid = color(base)
  const single = LAYERS.map(
    (layer) => [`${layer} sobre ${base}`, over(color(layer), solid)] as const,
  )
  // Vidro dentro de sheet (campos e chips).
  const sheet = over(color('--fc-glass-sheet'), solid)
  const nested = ['--fc-glass', '--fc-glass-strong'].map(
    (layer) => [`${layer} no sheet sobre ${base}`, over(color(layer), sheet)] as const,
  )
  return [[base, solid] as const, ...single, ...nested]
})

describe('contraste WCAG AA dos tokens de texto (texto normal, 4,5:1)', () => {
  it.each(['--fc-text', '--fc-text-2', '--fc-text-3'])('%s em todas as superfícies', (name) => {
    for (const [label, surface] of surfaces) {
      const ratio = contrast(over(color(name), surface), surface)
      expect(ratio, `${name} em ${label}: ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

/** Selos de estorno (FC2-EX-22): `RefundTag` é texto `--fc-info` sobre `--fc-glass` na linha. */
describe('contraste dos selos de estorno e do valor riscado (4,5:1)', () => {
  const lowest = (name: string, layer?: string) =>
    Math.min(
      ...surfaces.map(([, surface]) => {
        const background = layer ? over(color(layer), surface) : surface
        return contrast(over(color(name), background), background)
      }),
    )

  it.each([
    ['selo', '--fc-info', '--fc-glass'],
    ['selo com a linha pressionada', '--fc-info', '--fc-glass-strong'],
    ['valor riscado do gasto', '--fc-text', undefined],
    ['valor riscado a confirmar', '--fc-pend', undefined],
  ] as const)('%s', (label, name, layer) => {
    const ratio = lowest(name, layer)
    expect(ratio, `${label}: ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5)
  })
})
