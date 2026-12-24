import type { AvailableView } from '@/server/modules/budget'

import { CashChart } from './cash-chart'
import { CycleCash } from './cycle-cash'
import { DueSoon } from './due-soon'
import { Hero } from './hero'

/** Topo da Hoje: o Disponível e o que vence. No celular segue a ordem hero, vencimentos, caixa. */
export function AvailablePanel({ view }: { view: AvailableView }) {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
      <div className="flex min-w-0 flex-col gap-6">
        <Hero view={view} />
        <DueSoon view={view} />
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        <CashChart view={view} />
        <CycleCash view={view} />
      </div>
    </div>
  )
}
