import { Money, Sensitive } from '@/components/fc/privacy/sensitive'
import { CircleCheck } from 'lucide-react'

import { AmountText, Chip, EmptyState, GlassCard } from '@/components/fc'
import { Section } from '@/components/insights'
import type { PlanView } from '@/server/modules/budget'

import { LOAN_KIND_LABEL, monthlyRateLabel, monthYear } from './ui'

export function DebtsSection({ plan }: { plan: PlanView }) {
  const { debts, unavailable } = plan

  return (
    <Section title="Dívidas" hint="Da maior taxa para a menor">
      {unavailable.includes('DEBTS') ? (
        <EmptyState title="Não foi possível carregar as dívidas" description="Tente de novo." />
      ) : debts.items.length === 0 ? (
        <EmptyState
          icon={<CircleCheck />}
          title="Nenhuma dívida em aberto"
          description="Sem juros correndo este mês."
        />
      ) : (
        <GlassCard className="flex flex-col gap-4">
          <p className="fc-text-sub text-fc-text-2">
            Juros do mês{' '}
            <AmountText cents={debts.totalMonthlyCostCents} tone="out" className="fc-text-label" />
          </p>
          <ul className="flex flex-col gap-4">
            {debts.items.map((debt) => (
              <li
                key={debt.id}
                className="border-fc-divider flex flex-col gap-1 border-t pt-3 first:border-t-0 first:pt-0"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="fc-text-body text-fc-text min-w-28 flex-1 wrap-break-word">
                    {debt.name}
                  </span>
                  <AmountText
                    cents={debt.outstandingCents}
                    tone="debt"
                    className="fc-text-label ml-auto shrink-0"
                  />
                </div>
                <span className="fc-text-sub text-fc-text-2">
                  {LOAN_KIND_LABEL[debt.kind]} ·{' '}
                  <Sensitive>{monthlyRateLabel(debt.monthlyRate)}</Sensitive>
                </span>
                <span className="fc-text-sub text-fc-out">
                  Juros por mês <Money cents={debt.monthlyCostCents} />
                </span>
                <span className="fc-text-sub text-fc-text-2">
                  {debt.cycleInstallmentCents > 0 ? (
                    <>
                      Parcela do ciclo <Money cents={debt.cycleInstallmentCents} /> ·{' '}
                    </>
                  ) : null}
                  {debt.payoffDate
                    ? `quitação em ${monthYear(debt.payoffDate)}`
                    : 'sem previsão de quitação'}
                </span>
                {debt.overdueCount > 0 ? (
                  <div>
                    <Chip tone="pend">
                      Atrasada · <Money cents={debt.overdueCents} />
                    </Chip>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </GlassCard>
      )}
    </Section>
  )
}
