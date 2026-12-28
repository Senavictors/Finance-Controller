import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { RecurrencesView } from '@/components/planejar/recorrencias/recurrences-view'
import { validateSession } from '@/server/auth'
import { calendarDayInZone, getPlan } from '@/server/modules/budget'
import { getPlanDeps } from '@/server/modules/budget/infra/default-deps'
import { recurrenceInsights } from '@/server/modules/recurring'
import { getRecurrenceInsightDeps } from '@/server/modules/recurring/infra/insight-deps'

export const metadata: Metadata = { title: 'Recorrências' }

/** Só o nome do erro no log: mensagens podem carregar dados do usuário. */
async function orNull<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run()
  } catch (error) {
    console.error('[recorrencias] leitura falhou:', error instanceof Error ? error.name : 'unknown')
    return null
  }
}

/** Planejar > Recorrências (FC2-EX-24): Server Component fino sobre os use-cases de leitura. */
export default async function RecorrenciasPage() {
  const session = await validateSession()
  if (!session) redirect('/login')

  const { userId } = session
  const today = calendarDayInZone(new Date())
  const [insights, plan] = await Promise.all([
    orNull(() => recurrenceInsights(userId, getRecurrenceInsightDeps(), { today })),
    // Contas e categorias do formulário de recorrência.
    orNull(() => getPlan(userId, { today }, getPlanDeps())),
  ])

  return (
    <RecurrencesView
      overview={insights?.overview ?? null}
      health={insights?.health ?? null}
      suggestions={insights?.suggestions ?? null}
      dismissed={insights?.dismissed ?? null}
      plan={plan}
    />
  )
}
