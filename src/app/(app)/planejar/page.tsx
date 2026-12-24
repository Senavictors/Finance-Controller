import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { PlanningView } from '@/components/planejar/planning-view'
import { calendarDayInZone, getPlan } from '@/server/modules/budget'
import { getPlanDeps } from '@/server/modules/budget/infra/default-deps'
import { validateSession } from '@/server/auth'

export const metadata: Metadata = { title: 'Planejar' }

/** Planejar (FC2-F3-05): Server Component fino sobre o use-case `getPlan`. */
export default async function PlanejarPage() {
  const session = await validateSession()
  if (!session) redirect('/login')

  const plan = await getPlan(
    session.userId,
    { today: calendarDayInZone(new Date()) },
    getPlanDeps(),
  )
  return <PlanningView plan={plan} />
}
