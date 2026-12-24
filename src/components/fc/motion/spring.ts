/**
 * Molas do FC (FC2-F6-01). Único lugar com os números de rigidez/amortecimento.
 * Os easings CSS `--fc-spring-*` são gerados daqui por `scripts/gen-spring-tokens.mjs`.
 */
import { prefersReducedMotion } from './use-reduced-motion'

export type SpringConfig = { stiffness: number; damping: number; mass: number }

export const SPRINGS = {
  snappy: { stiffness: 520, damping: 38, mass: 1 },
  gentle: { stiffness: 260, damping: 28, mass: 1 },
} as const satisfies Record<string, SpringConfig>

/** Passo fixo (s): a integração não depende da taxa de quadros (60 ou 120 Hz). */
const STEP = 1 / 240
/** Teto por quadro (s): voltar do segundo plano não faz a mola saltar. */
const MAX_FRAME = 1 / 30
const REST_DISTANCE = 0.5
const REST_VELOCITY = 10

export type SpringState = { value: number; velocity: number }

/** Um passo de Euler semi-implícito em direção a `to`. */
export function stepSpring(
  { value, velocity }: SpringState,
  to: number,
  { stiffness, damping, mass }: SpringConfig,
  dt: number = STEP,
): SpringState {
  const acceleration = (-stiffness * (value - to) - damping * velocity) / mass
  const nextVelocity = velocity + acceleration * dt
  return { value: value + nextVelocity * dt, velocity: nextVelocity }
}

export type AnimateSpringOptions = {
  from: number
  to: number
  /** Velocidade inicial em unidades por segundo. */
  velocity?: number
  config?: SpringConfig
  /** Escreva só `transform`/`opacity` via ref; nunca `setState` por quadro. */
  onUpdate: (value: number) => void
  onDone?: () => void
}

/** Anima com rAF e devolve o cancelamento. Com movimento reduzido vai direto ao final. */
export function animateSpring({
  from,
  to,
  velocity = 0,
  config = SPRINGS.snappy,
  onUpdate,
  onDone,
}: AnimateSpringOptions): () => void {
  if (prefersReducedMotion()) {
    onUpdate(to)
    onDone?.()
    return () => {}
  }

  let state: SpringState = { value: from, velocity }
  let last: number | null = null
  let pending = 0
  let frame = 0

  const tick = (now: number) => {
    pending += last === null ? STEP : Math.min((now - last) / 1000, MAX_FRAME)
    last = now
    for (; pending >= STEP; pending -= STEP) state = stepSpring(state, to, config)

    if (Math.abs(state.value - to) < REST_DISTANCE && Math.abs(state.velocity) < REST_VELOCITY) {
      onUpdate(to)
      onDone?.()
      return
    }
    onUpdate(state.value)
    frame = requestAnimationFrame(tick)
  }

  frame = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(frame)
}
