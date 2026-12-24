import { CalendarClock, Trash2 } from 'lucide-react'

import { AmountText, Button, EmptyState, GlassCard, IconButton, ListRow } from '@/components/fc'
import { Section } from '@/components/insights'
import { formatCurrency } from '@/lib/format'
import { shortDay } from '@/lib/period'
import type { PlanSeries, PlanView } from '@/server/modules/budget'

import { SERIES_KIND_LABEL } from './ui'

export function RecurringSection({
  plan,
  busyId,
  onCreate,
  onDeactivate,
}: {
  plan: PlanView
  busyId: string | null
  onCreate: () => void
  onDeactivate: (series: PlanSeries) => void
}) {
  const { series, outstanding, fixedCents, unavailable } = plan
  const failed = unavailable.includes('RECURRING')

  return (
    <Section
      title="Contas fixas previstas"
      hint={`Contas e assinaturas neste ciclo: ${formatCurrency(fixedCents)}`}
    >
      {outstanding.length > 0 ? (
        <GlassCard aria-label="Atrasados" className="border-fc-pend/40 flex flex-col gap-1">
          <h3 className="fc-text-label text-fc-pend">Atrasados</h3>
          {outstanding.map((item) => (
            <ListRow
              key={item.id}
              title={item.name}
              subtitle={`${shortDay(item.date)} · ${item.daysOverdue} dias de atraso`}
              trailing={
                <AmountText cents={item.amountCents} tone={item.isIncome ? 'in' : 'pend'} />
              }
            />
          ))}
        </GlassCard>
      ) : null}

      {failed ? (
        <EmptyState
          title="Não foi possível carregar as contas fixas"
          description="Tente de novo."
        />
      ) : series.length === 0 ? (
        <EmptyState
          icon={<CalendarClock />}
          title="Nenhuma recorrência"
          description="Cadastre aluguel, internet e assinaturas para reservar o valor antes de gastar."
          action={<Button onClick={onCreate}>Nova recorrência</Button>}
        />
      ) : (
        <>
          <GlassCard padding="none" className="px-4 py-1">
            <ul>
              {series.map((item) => (
                <li
                  key={item.id}
                  className="border-fc-divider flex items-center gap-1 border-b last:border-b-0"
                >
                  <ListRow
                    divider={false}
                    className="min-w-0 flex-1"
                    title={item.name}
                    subtitle={[
                      SERIES_KIND_LABEL[item.kind],
                      item.nextDate ? `próxima ${shortDay(item.nextDate)}` : 'sem próxima data',
                      item.accountName,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    trailing={
                      <AmountText
                        cents={item.amountCents}
                        tone={item.kind === 'INCOME' ? 'in' : 'neutral'}
                      />
                    }
                  />
                  <IconButton
                    variant="ghost"
                    label={`Desativar ${item.name}`}
                    icon={<Trash2 className="size-4" />}
                    disabled={busyId === item.id}
                    onClick={() => onDeactivate(item)}
                  />
                </li>
              ))}
            </ul>
          </GlassCard>
          <Button variant="glass" onClick={onCreate}>
            Nova recorrência
          </Button>
        </>
      )}
    </Section>
  )
}
