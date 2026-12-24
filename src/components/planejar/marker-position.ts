/** Posições das barras da tela Planejar (RN-03). Puro; só apresentação. */

/** Percentual 0..100 truncado a 1 casa; referência zero ou negativa vira 0. */
function percentOf(part: number, total: number): number {
  if (total <= 0) return 0
  return Math.min(100, Math.max(0, Math.floor((part * 1000) / total) / 10))
}

/** Marcador do dia: `valor × dayIndex / daysInCycle`, como posição na barra. */
export function markerPercent(dayIndex: number, daysInCycle: number): number {
  return percentOf(dayIndex, daysInCycle)
}

/** Quanto do valor "deveria" ter sido usado até hoje, nunca acima dele. */
export function markerAmountCents(cents: number, dayIndex: number, daysInCycle: number): number {
  if (daysInCycle <= 0) return 0
  return Math.floor((cents * Math.min(dayIndex, daysInCycle)) / daysInCycle)
}

export function fillPercent(spentCents: number, totalCents: number): number {
  return percentOf(spentCents, totalCents)
}
