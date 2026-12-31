import { Money } from '@/components/fc/privacy/sensitive'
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
import { LimitList } from '@/components/limits/limit-list'
import { shortDay } from '@/lib/period'
import type { PlanFlex, PlanView } from '@/server/modules/budget'

import { ancestorIds, type CategoryParents } from './category-parents'
import { fillPercent, markerAmountCents, markerPercent } from './marker-position'

const STATUS_TONE = { OK: 'in', WARN: 'pend', OVER: 'out' } as const

const overallTone = (flex: PlanFlex): ProgressTone =>
  flex.remainingCents < 0 ? 'out' : flex.pace !== null && flex.pace > 1 ? 'pend' : 'iris'

export function BudgetSection({
  plan,
  busy,
  onEdit,
  onUseSuggestion,
  categoryParents = {},
}: {
  plan: PlanView
  busy: boolean
  onEdit: () => void
  onUseSuggestion: (cents: number) => void
  categoryParents?: CategoryParents | null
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
  const { suggestion, limits } = flex
  // Categorias que têm alguma subcategoria também na lista.
  const withListedChildren = new Set(
    flex.categories.flatMap((category) =>
      category.categoryId === null ? [] : ancestorIds(category.categoryId, categoryParents ?? {}),
    ),
  )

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
              // Só a barra com limite próprio soma as subcategorias.
              const sumsChildren =
                planned !== null &&
                category.categoryId !== null &&
                withListedChildren.has(category.categoryId)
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
                      tone={hasFlex || planned !== null ? STATUS_TONE[category.status] : 'iris'}
                    />
                    {planned !== null ? (
                      <span className="fc-text-sub text-fc-text-2">
                        de <Money cents={planned} /> · ideal até hoje{' '}
                        <Money
                          cents={markerAmountCents(planned, cycle.dayIndex, cycle.daysInCycle)}
                        />
                        {sumsChildren ? ' · com as subcategorias' : null}
                      </span>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        </GlassCard>
      ) : null}

      {limits.items.some((item) => item.kind === 'CATEGORY') ? (
        <GlassCard aria-label="Limites" className="flex flex-col gap-3">
          <h3 className="fc-text-caption text-fc-text-2 uppercase">Limites</h3>
          <LimitList
            items={limits.items}
            markerAt={marker / 100}
            restExtra={<RestDetails categories={limits.restCategories} />}
          />
        </GlassCard>
      ) : null}
    </Section>
  )
}

/** De onde vem o gasto de "Lazer e outros". */
function RestDetails({ categories }: { categories: PlanFlex['limits']['restCategories'] }) {
  return (
    <details>
      <summary className="fc-text-label text-fc-iris-hi focus-visible:outline-fc-iris rounded-fc-sm min-h-fc-touch flex cursor-pointer items-center outline-none focus-visible:outline-2">
        O que entra aqui
      </summary>
      <div className="flex flex-col gap-2">
        <p className="fc-text-sub text-fc-text-2">
          É o Flex menos os outros limites. Para mudar, edite o Flex.
        </p>
        {categories.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {categories.map((category) => (
              <li
                key={category.categoryId ?? 'none'}
                className="flex flex-wrap items-baseline justify-between gap-x-3"
              >
                <span className="fc-text-sub text-fc-text line-clamp-2 min-w-28 flex-1 wrap-break-word">
                  {category.name}
                </span>
                <AmountText
                  cents={category.spentCents}
                  tone="neutral"
                  className="fc-text-sub ml-auto"
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="fc-text-sub text-fc-text-2">Nenhum gasto aqui neste ciclo.</p>
        )}
      </div>
    </details>
  )
}
