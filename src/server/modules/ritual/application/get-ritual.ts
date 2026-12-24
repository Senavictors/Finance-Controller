import { deriveDays } from '../domain/derive-days'
import { computeStreak, type Streak } from '../domain/streak'

export interface RitualRepository {
  /** Instantes em que o dono registrou lançamentos (manual, captura, bot). */
  listLoggedAt(userId: string, since: Date): Promise<Date[]>
  /** Itens na fila de revisão. */
  getPending(userId: string): Promise<{ count: number; oldestAt: Date | null }>
}

export type RitualView = Streak & { pendingReview: number }

/** Janela de busca da sequência. */
const WINDOW_DAYS = 400

export async function getRitual(
  userId: string,
  { now, dayOf }: { now: Date; dayOf: (instant: Date) => string },
  repository: RitualRepository,
): Promise<RitualView> {
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000)
  const [loggedAt, pending] = await Promise.all([
    repository.listLoggedAt(userId, since),
    repository.getPending(userId),
  ])
  const days = deriveDays({
    loggedDates: loggedAt.map(dayOf),
    oldestPendingDate: pending.oldestAt ? dayOf(pending.oldestAt) : null,
  })
  return { ...computeStreak(days, dayOf(now)), pendingReview: pending.count }
}
