import { Target } from 'lucide-react'

import { AmountText, Button, Chip, EmptyState, GlassCard, ProgressBar } from '@/components/fc'
import { Section } from '@/components/insights'
import { formatCurrency } from '@/lib/format'
import type { PlanView } from '@/server/modules/budget'
import type { GoalView } from '@/server/modules/goals'

import { fullDate, GOAL_KIND_LABEL, monthYear } from './ui'

function GoalCard({ goal, onContribute }: { goal: GoalView; onContribute: (g: GoalView) => void }) {
  const { progress } = goal
  // Quitação segue a dívida; desejo comprado e meta arquivada não recebem aporte.
  const canContribute = goal.kind !== 'DEBT_PAYOFF' && !goal.purchased

  return (
    <GlassCard as="li" className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <h3 className="fc-text-body text-fc-text min-w-0 truncate">{goal.name}</h3>
        <Chip>{GOAL_KIND_LABEL[goal.kind]}</Chip>
      </div>
      <ProgressBar
        label={`Progresso de ${goal.name}`}
        value={progress.percent / 100}
        tone={goal.reached ? 'in' : progress.onTrack === false ? 'pend' : 'iris'}
      />
      <p className="fc-text-sub text-fc-text-2">
        <AmountText cents={goal.savedCents} tone="neutral" className="fc-text-sub" /> de{' '}
        {formatCurrency(goal.targetCents)} ·{' '}
        {goal.reached ? 'alcançada' : `faltam ${formatCurrency(progress.remainingCents)}`}
      </p>
      {!goal.reached && progress.monthlyNeededCents !== null && goal.targetDate ? (
        <p className="fc-text-sub text-fc-text-2">
          {formatCurrency(progress.monthlyNeededCents)} por mês até {fullDate(goal.targetDate)}
        </p>
      ) : null}
      {progress.etaDate ? (
        <p className="fc-text-sub text-fc-text-2">Previsão: {monthYear(progress.etaDate)}</p>
      ) : null}
      {canContribute ? (
        <Button variant="glass" onClick={() => onContribute(goal)}>
          Aportar
        </Button>
      ) : null}
    </GlassCard>
  )
}

export function GoalsSection({
  plan,
  onCreate,
  onContribute,
}: {
  plan: PlanView
  onCreate: () => void
  onContribute: (goal: GoalView) => void
}) {
  return (
    <Section title="Metas" hint="Reserva, prioridades, desejos e quitações">
      {plan.unavailable.includes('GOALS') ? (
        <EmptyState title="Não foi possível carregar as metas" description="Tente de novo." />
      ) : plan.goals.length === 0 ? (
        <EmptyState
          icon={<Target />}
          title="Nenhuma meta ainda"
          description="Comece pela reserva de emergência."
          action={<Button onClick={onCreate}>Nova meta</Button>}
        />
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {plan.goals.map((goal) => (
              <GoalCard key={goal.id} goal={goal} onContribute={onContribute} />
            ))}
          </ul>
          <Button variant="glass" onClick={onCreate}>
            Nova meta
          </Button>
        </>
      )}
    </Section>
  )
}
