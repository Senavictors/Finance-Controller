import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { PlanningView } from '@/components/planejar/planning-view'
import { calendarDayInZone, getBudgetCycle, getPlan } from '@/server/modules/budget'
import { getBudgetDeps, getPlanDeps } from '@/server/modules/budget/infra/default-deps'
import { listSeries } from '@/server/modules/recurring'
import { getRecurringDeps } from '@/server/modules/recurring/infra/default-deps'
import { validateSession } from '@/server/auth'

export const metadata: Metadata = { title: 'Planejar' }

/** Só o nome do erro no log: mensagens podem carregar dados do usuário. */
async function orElse<T>(fallback: T, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    console.error('[planejar] leitura falhou:', error instanceof Error ? error.name : 'unknown')
    return fallback
  }
}

/** Planejar (FC2-F3-05): Server Component fino sobre os use-cases de leitura. */
export default async function PlanejarPage() {
  const session = await validateSession()
  if (!session) redirect('/login')

  const { userId } = session
  const today = calendarDayInZone(new Date())
  const [plan, series, budget] = await Promise.all([
    getPlan(userId, { today }, getPlanDeps()),
    // Edição e reativação precisam da série inteira; linhas e renda esperada, do ciclo.
    orElse([], () => listSeries(userId, { today }, getRecurringDeps())),
    orElse(null, () => getBudgetCycle(userId, { today }, getBudgetDeps())),
  ])
  return <PlanningView plan={plan} series={series} budget={budget} />
}
