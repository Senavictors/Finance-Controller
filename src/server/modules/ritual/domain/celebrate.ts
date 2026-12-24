export type CelebrationEvent = 'INBOX_ZERO' | 'GOAL_REACHED'

/** Só na transição dentro da sessão; abrir já concluído não celebra. */
export function shouldCelebrate(
  event: CelebrationEvent,
  prev: number,
  next: number,
  alreadyCelebrated = false,
): boolean {
  if (alreadyCelebrated) return false
  return event === 'INBOX_ZERO' ? prev > 0 && next === 0 : prev < 100 && next >= 100
}
