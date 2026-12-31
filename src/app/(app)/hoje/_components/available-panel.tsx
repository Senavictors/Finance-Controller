import type { AvailableView } from '@/server/modules/budget'

import { CashChart } from './cash-chart'
import { CycleCash } from './cycle-cash'
import { DueSoon } from './due-soon'
import { Hero } from './hero'
import { LimitsCard } from './limits-card'

/**
 * Topo da Hoje: limites, o Disponível e o que vence. No celular a ordem é limites, hero,
 * transporte (slot), vencimentos, caixa; no Aperto, o que vence antes do salário é o mais urgente:
 * hero, transporte, limites, vencimentos. O DOM segue a ordem da tela.
 */
export function AvailablePanel({
  view,
  transport,
}: {
  view: AvailableView
  transport?: React.ReactNode
}) {
  const squeeze = view.mode === 'APERTO'
  const limits = <LimitsCard view={view} />

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
      <div className="flex min-w-0 flex-col gap-6">
        {squeeze ? null : limits}
        <Hero view={view} />
        {transport}
        {squeeze ? limits : null}
        <DueSoon view={view} />
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        <CashChart view={view} />
        <CycleCash view={view} />
      </div>
    </div>
  )
}
