import { afterEach, describe, expect, it, vi } from 'vitest'

import { createDragTracker, isScrolledToTop } from './drag-tracker'
import { decideSheetRelease, rubber } from './sheet-release'
import { animateSpring, SPRINGS, stepSpring, type SpringConfig } from './spring'
import { tabDirection, tabIndex } from './tab-direction'

afterEach(() => vi.unstubAllGlobals())

describe('decideSheetRelease (altura 600)', () => {
  it.each([
    [100, 0, 'stay'],
    [179, 0, 'stay'],
    [180, 0, 'close'],
    [200, 0, 'close'],
    [40, 0.8, 'close'],
    [40, 0.49, 'stay'],
    [500, -0.4, 'stay'],
    [0, 0, 'stay'],
    [-80, 0, 'stay'],
  ])('distância %d, velocidade %d => %s', (distance, velocity, expected) => {
    expect(decideSheetRelease({ distance, velocity, height: 600 })).toBe(expected)
  })
})

describe('rubber', () => {
  it('começa em zero, cresce e nunca chega ao limite', () => {
    expect(rubber(0)).toBe(0)
    expect(rubber(120)).toBeCloseTo(42.6, 1)
    expect(rubber(1000)).toBeLessThan(120)
    expect(rubber(1000)).toBeGreaterThan(rubber(500))
  })
})

describe('createDragTracker', () => {
  it('segue o dedo para baixo, resiste para cima e mede a velocidade recente', () => {
    const tracker = createDragTracker(100, 0)
    expect(tracker.move(80, 10)).toBeCloseTo(-rubber(20))
    expect(tracker.move(130, 200)).toBe(30)
    tracker.move(190, 250)
    expect(tracker.release(250)).toEqual({ distance: 90, velocity: 1.2 })
  })

  it('dedo parado antes de soltar não conta como flick', () => {
    const tracker = createDragTracker(0, 0)
    tracker.move(100, 20)
    expect(tracker.release(400)).toEqual({ distance: 100, velocity: 0 })
  })
})

describe('isScrolledToTop', () => {
  const body = { scrollTop: 0, parentElement: null }

  it('bloqueia quando o corpo ou um filho está rolado', () => {
    expect(isScrolledToTop({ scrollTop: 0, parentElement: body }, body)).toBe(true)
    expect(isScrolledToTop({ scrollTop: 5, parentElement: body }, body)).toBe(false)
    const scrolled = { scrollTop: 30, parentElement: null }
    expect(isScrolledToTop({ scrollTop: 0, parentElement: scrolled }, scrolled)).toBe(false)
  })
})

/** Último instante (s) fora da faixa de 2% do degrau 0 -> 1. */
function settleTime(config: SpringConfig): number {
  let state = { value: 0, velocity: 0 }
  let settled = 0
  for (let i = 1; i <= 480; i++) {
    state = stepSpring(state, 1, config)
    if (Math.abs(1 - state.value) > 0.02) settled = i / 240
  }
  return settled
}

describe('spring', () => {
  it('acomoda em menos de 0,3 s (snappy) e 0,4 s (gentle)', () => {
    expect(settleTime(SPRINGS.snappy)).toBeLessThan(0.3)
    expect(settleTime(SPRINGS.gentle)).toBeLessThan(0.4)
  })

  it('a velocidade inicial é respeitada', () => {
    expect(stepSpring({ value: 0, velocity: 1000 }, 0, SPRINGS.snappy).value).toBeGreaterThan(0)
  })

  it('com movimento reduzido aplica o valor final de imediato', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })
    const onUpdate = vi.fn()
    const onDone = vi.fn()
    animateSpring({ from: 200, to: 0, onUpdate, onDone })
    expect(onUpdate.mock.calls).toEqual([[0]])
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('termina exatamente no alvo e o cancelamento interrompe', () => {
    let queue: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queue.push(cb))
    vi.stubGlobal('cancelAnimationFrame', () => {
      queue = []
    })
    const run = () => {
      for (let t = 0; queue.length && t < 3000; t += 8) queue.shift()!(t)
    }

    const values: number[] = []
    animateSpring({ from: 200, to: 0, onUpdate: (v) => values.push(v) })
    run()
    expect(values.at(-1)).toBe(0)

    const onUpdate = vi.fn()
    animateSpring({ from: 200, to: 0, onUpdate })()
    run()
    expect(onUpdate).not.toHaveBeenCalled()
  })
})

describe('direção da aba', () => {
  it.each([
    ['/hoje', '/lancamentos', 'forward'],
    ['/cartoes', '/planejar', 'back'],
    ['/planejar', '/mais', 'forward'],
    ['/mais/contas', '/hoje', 'back'],
    ['/lancamentos', '/lancamentos/inbox', null],
  ])('%s -> %s = %s', (from, to, expected) => {
    expect(tabDirection(tabIndex(from), tabIndex(to))).toBe(expected)
  })

  it('primeira carga não anima', () => {
    expect(tabDirection(null, 2)).toBeNull()
  })
})
