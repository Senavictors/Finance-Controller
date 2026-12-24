export type TabDirection = 'forward' | 'back' | null

const TAB_ORDER = ['hoje', 'lancamentos', 'planejar', 'cartoes', 'mais']

/** Posição da aba pelo primeiro segmento do caminho; `-1` fora das abas. */
export function tabIndex(pathname: string): number {
  return TAB_ORDER.indexOf(pathname.split('/')[1] ?? '')
}

/** Direção da entrada; `null` na primeira carga, fora das abas ou dentro da mesma aba. */
export function tabDirection(from: number | null, to: number): TabDirection {
  if (from === null || from < 0 || to < 0 || from === to) return null
  return to > from ? 'forward' : 'back'
}
