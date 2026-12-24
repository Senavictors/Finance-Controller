import { AmountText, GlassCard } from '@/components/fc'
import { Section, Stat } from '@/components/insights'
import type { PlanView } from '@/server/modules/budget'

import { decimal1 } from './ui'

export function LivingCostSection({ plan }: { plan: PlanView }) {
  const { monthlyCents, perDayCents, monthsCovered } = plan.livingCost

  return (
    <Section title="Quanto custa a sua vida" hint="Fixas, parcelas, DAS, provisões e flex médio">
      <GlassCard className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <span className="fc-text-caption text-fc-text-2 uppercase">Por mês</span>
          <AmountText cents={monthlyCents} tone="neutral" className="fc-text-title" />
        </div>
        <Stat label="Por dia" cents={perDayCents} />
        <p className="fc-text-sub text-fc-text-2">
          {monthsCovered === null
            ? 'Sem custos registrados para comparar com a reserva.'
            : `Sua reserva cobre ${decimal1(monthsCovered)} meses.`}
        </p>
      </GlassCard>
    </Section>
  )
}
