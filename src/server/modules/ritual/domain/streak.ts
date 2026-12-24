/** Sequência com folga, sem punição (FC2-F6-02). Datas `AAAA-MM-DD` no fuso de negócio. */
export interface RitualDayInput {
  date: string
  inboxDone: boolean
  loggedDone: boolean
  noSpend?: boolean
}

export interface Streak {
  streak: number
  graceUsed: number
  todayState: 'DONE' | 'PENDING'
  weekDone: number
}

const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10)

export const isComplete = (day: RitualDayInput) =>
  day.inboxDone && (day.loggedDone || Boolean(day.noSpend))

/** Folga: uma falha a cada janela móvel de 7 dias. Hoje incompleto não quebra. */
export function computeStreak(days: RitualDayInput[], today: string): Streak {
  const done = new Set(days.filter(isComplete).map((day) => day.date))
  const todayDone = done.has(today)
  const oldest = [...done].sort()[0]

  let streak = todayDone ? 1 : 0
  const misses: number[] = []
  let pendingMiss = 0
  let graceUsed = 0
  for (let ago = 1; oldest && shift(today, -ago) >= oldest; ago++) {
    if (done.has(shift(today, -ago))) {
      streak++
      // A falha só conta como folga se a sequência continuar antes dela.
      graceUsed += pendingMiss
      pendingMiss = 0
    } else {
      const last = misses.at(-1)
      if (last !== undefined && ago - last < 7) break
      misses.push(ago)
      pendingMiss++
    }
  }

  const week = Array.from({ length: 7 }, (_, ago) => shift(today, -ago))
  return {
    streak,
    graceUsed,
    todayState: todayDone ? 'DONE' : 'PENDING',
    weekDone: week.filter((date) => done.has(date)).length,
  }
}
