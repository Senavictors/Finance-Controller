import Link from 'next/link'
import { CalendarClock, ChevronRight, Trash2 } from 'lucide-react'

import {
  AmountText,
  Button,
  EmptyState,
  GlassCard,
  IconButton,
  ListRow,
  formatAmountText,
} from '@/components/fc'
import { Section } from '@/components/insights'
import { shortDay } from '@/lib/period'
import type { PlanSeries, PlanView } from '@/server/modules/budget'
import type { SeriesView } from '@/server/modules/recurring'

import { SERIES_KIND_LABEL } from './ui'

export function RecurringSection({
  plan,
  busyId,
  allSeries,
  onCreate,
  onEdit,
  onDeactivate,
  onReactivate,
}: {
  plan: PlanView
  busyId: string | null
  onCreate: () => void
  onDeactivate: (series: PlanSeries) => void
  /** Todas as séries, inclusive desativadas: base da edição e da reativação. */
  allSeries: SeriesView[]
  onEdit: (series: SeriesView) => void
  onReactivate: (series: SeriesView) => void
}) {
  const { series, outstanding, fixedCents, unavailable } = plan
  const failed = unavailable.includes('RECURRING')
  const byId = new Map(allSeries.map((item) => [item.id, item]))
  const inactive = allSeries.filter((item) => !item.isActive)

  return (
    <Section
      title="Contas fixas previstas"
      hint={`Contas e assinaturas neste ciclo: ${formatAmountText(fixedCents)}`}
    >
      <Button asChild variant="glass" className="justify-between">
        <Link href="/planejar/recorrencias">
          Ver todas as recorrências
          <ChevronRight aria-hidden="true" className="size-4" />
        </Link>
      </Button>

      {outstanding.length > 0 ? (
        <GlassCard aria-label="Atrasados" className="border-fc-pend/40 flex flex-col gap-1">
          <h3 className="fc-text-label text-fc-pend">Atrasados</h3>
          {outstanding.map((item) => (
            <ListRow
              key={item.id}
              wrap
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
                    wrap
                    divider={false}
                    className="min-w-0 flex-1"
                    title={item.name}
                    onPress={byId.has(item.id) ? () => onEdit(byId.get(item.id)!) : undefined}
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

      {inactive.length > 0 ? (
        <GlassCard aria-label="Recorrências desativadas" className="flex flex-col gap-1">
          <h3 className="fc-text-caption text-fc-text-2 uppercase">Desativadas</h3>
          <ul>
            {inactive.map((item) => (
              <li key={item.id} className="flex items-center gap-2">
                <ListRow
                  wrap
                  divider={false}
                  className="min-w-0 flex-1"
                  title={item.name}
                  subtitle={SERIES_KIND_LABEL[item.kind]}
                />
                <Button
                  variant="ghost"
                  aria-label={`Reativar ${item.name}`}
                  disabled={busyId === item.id}
                  onClick={() => onReactivate(item)}
                >
                  Reativar
                </Button>
              </li>
            ))}
          </ul>
        </GlassCard>
      ) : null}
    </Section>
  )
}
