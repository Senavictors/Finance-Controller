/** Regras puras do gesto de arrastar a sheet. Distância em px, velocidade em px/ms (+ = baixo). */

const CLOSE_VELOCITY = 0.5
const KEEP_VELOCITY = -0.3
const CLOSE_RATIO = 0.3
const RUBBER_LIMIT = 120
const RUBBER_COEFFICIENT = 0.55

export type SheetRelease = 'close' | 'stay'

export function decideSheetRelease({
  distance,
  velocity,
  height,
}: {
  distance: number
  velocity: number
  height: number
}): SheetRelease {
  if (distance <= 0 || velocity <= KEEP_VELOCITY) return 'stay'
  if (velocity >= CLOSE_VELOCITY || distance >= CLOSE_RATIO * height) return 'close'
  return 'stay'
}

/** Resistência ao puxar para além do limite: cresce cada vez menos, nunca passa de `limit`. */
export function rubber(x: number, limit: number = RUBBER_LIMIT): number {
  return (1 - 1 / ((x * RUBBER_COEFFICIENT) / limit + 1)) * limit
}
