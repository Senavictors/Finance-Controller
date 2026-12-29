import { Money, Sensitive } from '@/components/fc/privacy/sensitive'
import { PiggyBank } from 'lucide-react'

import {
  AmountText,
  Banner,
  Button,
  CategoryIcon,
  EmptyState,
  GlassCard,
  ProgressBar,
  formatAmountText,
  type ProgressTone,
} from '@/components/fc'
import { Section } from '@/components/insights'
import { shortDay } from '@/lib/period'
import { cn } from '@/lib/utils'
import type { PlanFlex, PlanView } from '@/server/modules/budget'

import { fillPercent, markerAmountCents, markerPercent } from './marker-position'

const STATUS = {
  OK: { label: 'OK', tone: 'in', text: 'text-fc-in' },
  WARN: { label: 'Atenção', tone: 'pend', text: 'text-fc-pend' },
  OVER: { label: 'Estourado', tone: 'out', text: 'text-fc-out' },
} as const

const overallTone = (flex: PlanFlex): ProgressTone =>
  flex.remainingCents < 0 ? 'out' : flex.pace !== null && flex.pace > 1 ? 'pend' : 'iris'

export function BudgetSection({
  plan,
  busy,
  onEdit,
  onUseSuggestion,
}: {
  plan: PlanView
  busy: boolean
  onEdit: () => void
  onUseSuggestion: (cents: number) => void
}) {
  const { flex, cycle } = plan
  const hint = `${shortDay(cycle.start)} a ${shortDay(cycle.end)} · dia ${cycle.dayIndex} de ${cycle.daysInCycle}`

  if (!flex) {
    return (
      <Section title="Orçamento do ciclo" hint={hint}>
        <EmptyState title="Não foi possível carregar o orçamento" description="Tente de novo." />
      </Section>
    )
  }

  const hasFlex = flex.flexCents > 0
  const marker = markerPercent(cycle.dayIndex, cycle.daysInCycle)
  const { suggestion } = flex

  return (
    <Section title="Orçamento do ciclo" hint={hint}>
      {flex.inheritedFrom ? (
        <Banner tone="info" title="Herdado do ciclo anterior">
          Confira os valores e ajuste se precisar.
        </Banner>
      ) : null}

      {hasFlex ? (
        <GlassCard className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="flex flex-col gap-1">
              <span className="fc-text-caption text-fc-text-2 uppercase">Restante do flex</span>
              <AmountText
                cents={flex.remainingCents}
                tone={flex.remainingCents < 0 ? 'out' : 'neutral'}
                className="fc-text-title"
              />
            </div>
            <Button variant="glass" onClick={onEdit}>
              Editar flex
            </Button>
          </div>
          <ProgressBar
            label="Gasto do flex no ciclo"
            value={fillPercent(flex.spentCents, flex.flexCents) / 100}
            markerAt={marker / 100}
            tone={overallTone(flex)}
          />
          <p className="fc-text-sub text-fc-text-2">
            <Money cents={flex.spentCents} /> de <Money cents={flex.flexCents} /> · ideal até hoje{' '}
            <Money cents={flex.idealSpentTodayCents} />
          </p>
          <p className="fc-text-sub text-fc-text-2">
            Colchão <Money cents={flex.cushionCents} />
          </p>
        </GlassCard>
      ) : (
        <EmptyState
          icon={<PiggyBank />}
          title="Defina o flex deste ciclo"
          description={`Quanto você pode gastar no dia a dia. Já foram ${formatAmountText(flex.spentCents)}${
            flex.categories.length > 0 ? '; as barras abaixo mostram a parte de cada categoria' : ''
          }.`}
          action={<Button onClick={onEdit}>Definir flex</Button>}
        />
      )}

      {suggestion && suggestion.flexCents !== flex.flexCents ? (
        <GlassCard className="flex flex-wrap items-center justify-between gap-2">
          <p className="fc-text-sub text-fc-text-2">
            Sugerido: <Money cents={suggestion.flexCents} />
          </p>
          <Button
            variant="glass"
            disabled={busy}
            onClick={() => onUseSuggestion(suggestion.flexCents)}
          >
            usar
          </Button>
        </GlassCard>
      ) : null}

      {flex.categories.length > 0 ? (
        <GlassCard aria-label="Gasto flex por categoria">
          <ul className="flex flex-col gap-4">
            {flex.categories.map((category) => {
              const planned = category.plannedCents
              // Sem flex, a barra é a parte da categoria no total já gasto.
              const reference = planned ?? (hasFlex ? flex.flexCents : flex.spentCents)
              return (
                <li key={category.categoryId ?? 'none'} className="flex items-center gap-3">
                  <CategoryIcon
                    icon={category.icon ?? undefined}
                    colorKey={category.colorKey ?? undefined}
                    size="sm"
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="fc-text-body text-fc-text min-w-28 flex-1 wrap-break-word">
                        {category.name}
                      </span>
                      <AmountText
                        cents={category.spentCents}
                        tone="neutral"
                        className="fc-text-label ml-auto shrink-0"
                      />
                    </div>
                    <ProgressBar
                      label={`Gasto em ${category.name}`}
                      value={fillPercent(category.spentCents, reference) / 100}
                      markerAt={planned === null ? undefined : marker / 100}
                      tone={hasFlex || planned !== null ? STATUS[category.status].tone : 'iris'}
                    />
                    {planned !== null ? (
                      <span className="fc-text-sub text-fc-text-2">
                        de <Money cents={planned} /> · ideal até hoje{' '}
                        <Money
                          cents={markerAmountCents(planned, cycle.dayIndex, cycle.daysInCycle)}
                        />
                      </span>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        </GlassCard>
      ) : null}

      {flex.watchlists.length > 0 ? (
        <GlassCard aria-label="Categorias vigiadas" className="flex flex-col gap-2">
          <h3 className="fc-text-caption text-fc-text-2 uppercase">Vigiadas</h3>
          <ul className="flex flex-col gap-2">
            {flex.watchlists.map((watch) => (
              <li
                key={watch.categoryId}
                className="flex flex-wrap items-baseline justify-between gap-x-3"
              >
                <span className="fc-text-body text-fc-text min-w-28 flex-1 wrap-break-word">
                  {watch.name}
                </span>
                <span className={cn('fc-text-label ml-auto', STATUS[watch.status].text)}>
                  {STATUS[watch.status].label} · <Sensitive>{Math.round(watch.pct)}%</Sensitive> de{' '}
                  <Money cents={watch.limitCents} />
                </span>
              </li>
            ))}
          </ul>
        </GlassCard>
      ) : null}
    </Section>
  )
}
