import { addDays, fromIsoDate, toIsoDate } from '../domain/dates'
import { DEFAULT_DAY_TOLERANCE, selectOutstanding } from '../domain/outstanding'
import type { SeriesKind } from '../domain/series'
import type { RecurringDeps } from './ports'
import { isOriginLeg, listAll } from './shared'

export interface OutstandingItem {
  /** Id do lançamento `PLANNED` (o mesmo de `id`). */
  id: string
  transactionId: string
  accountId: string
  categoryId: string | null
  seriesId: string | null
  seriesName: string | null
  seriesKind: SeriesKind | null
  /** Centavos, assinado. */
  amount: number
  /** `YYYY-MM-DD`. */
  date: string
  description: string
  dayTolerance: number
  daysOverdue: number
  /** Entrada em atraso: a UI oferece "confirmar recebimento". */
  isIncome: boolean
}

/** Previstos vencidos além da tolerância, do mais antigo para o mais recente. */
export async function listOutstanding(
  userId: string,
  today: string,
  deps: Pick<RecurringDeps, 'repo' | 'ledger'>,
): Promise<OutstandingItem[]> {
  const to = fromIsoDate(addDays(today, -1))
  const planned = (
    await listAll((input) => deps.ledger.listTransactions({ userId }, input), {
      status: 'PLANNED',
      to,
    })
  ).filter(isOriginLeg)
  // O serviço público do ledger limita a página, mas o cursor cobre o total.
  const seriesIds = [...new Set(planned.flatMap((t) => (t.seriesId ? [t.seriesId] : [])))]
  const series = new Map((await deps.repo.findSeriesByIds(userId, seriesIds)).map((s) => [s.id, s]))

  return selectOutstanding(
    planned.map((t) => {
      const own = t.seriesId ? series.get(t.seriesId) : undefined
      return {
        id: t.id,
        transactionId: t.id,
        accountId: t.accountId,
        categoryId: t.categoryId,
        seriesId: t.seriesId,
        seriesName: own?.name ?? null,
        seriesKind: own?.kind ?? null,
        amount: t.amount,
        date: toIsoDate(t.date),
        description: t.description,
        dayTolerance: own?.dayTolerance ?? DEFAULT_DAY_TOLERANCE,
        isIncome: t.kind === 'INCOME',
      }
    }),
    today,
  )
}
