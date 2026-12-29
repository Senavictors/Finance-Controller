/** Blocos da tela de relatórios. Só apresentam: os números chegam prontos de `reports/domain`. */
import { Money, Sensitive } from '@/components/fc/privacy/sensitive'
import { AmountText, EmptyState, GlassCard } from '@/components/fc'
import {
  BarList,
  MonthBars,
  Section,
  StackedBar,
  Stat,
  categoryColorKey,
} from '@/components/insights'
import { monthLabel } from '@/lib/period'
import type { CategoryBreakdown } from '@/server/modules/reports/domain/by-category'
import type { Cashflow } from '@/server/modules/reports/domain/cashflow'
import type { InterestOrigin, InterestReport } from '@/server/modules/reports/domain/interest-paid'
import type { NatureKey, NatureSplit } from '@/server/modules/reports/domain/nature-split'

const NATURE_COLORS: Record<NatureKey, string> = {
  MUST: 'cat-8',
  NEED: 'cat-6',
  WANT: 'cat-5',
  NONE: 'cat-10',
}

const ORIGIN_COLORS: Record<InterestOrigin, string> = {
  loan: 'cat-4',
  card: 'cat-9',
  account: 'cat-3',
  iof: 'cat-1',
  fees: 'cat-7',
  penalties: 'cat-5',
}

const shortMonth = (month: string) => `${monthLabel(month, { short: true })}/${month.slice(2, 4)}`

/** "↑ 20% vs. anterior"; sem base de comparação, "novo". */
function trend(delta: number | null): string {
  if (delta === null) return 'novo'
  if (delta === 0) return 'igual ao anterior'
  return `${delta > 0 ? '↑' : '↓'} ${Math.abs(delta).toLocaleString('pt-BR')}% vs. anterior`
}

export function CashflowSection({
  cashflow,
  currentMonth,
}: {
  cashflow: Cashflow
  currentMonth: string
}) {
  const { totals, months } = cashflow
  return (
    <Section title="Fluxo de caixa" hint="Visão de caixa: cartão pesa quando a fatura é paga">
      <GlassCard variant="strong" padding="lg" className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <span className="fc-text-caption text-fc-text-2 uppercase">Resultado</span>
          <AmountText cents={totals.net} size="hero" showSign />
        </div>
        <div className="flex flex-wrap gap-4">
          <Stat label="Entrou" cents={totals.inflow} tone="in" />
          <Stat label="Saiu" cents={totals.outflow} />
        </div>
        {totals.refunds > 0 ? (
          <p className="fc-text-sub text-fc-text-2">
            Do que entrou, <Money cents={totals.refunds} /> são estornos e reembolsos, não renda.
          </p>
        ) : null}
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-10">
          {months.length > 1 ? (
            <div className="min-w-0 flex-1">
              <MonthBars
                current={currentMonth}
                labels={{
                  title: 'Entradas e saídas por mês',
                  expense: 'Saídas',
                  over: 'Saídas acima das entradas',
                }}
                points={months.map((month) => ({
                  month: month.month,
                  income: month.inflow,
                  expense: month.outflow,
                  net: month.net,
                  count: month.count,
                }))}
              />
            </div>
          ) : null}
          <ul className="flex min-w-0 flex-1 flex-col">
            {months.map((month) => (
              <li
                key={month.month}
                className="border-fc-divider flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b py-2.5 last:border-b-0"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="fc-text-body text-fc-text">{shortMonth(month.month)}</span>
                  <span className="fc-text-sub text-fc-text-3 fc-tabular">
                    <span className="whitespace-nowrap">
                      + <Money cents={month.inflow} />
                    </span>{' '}
                    ·{' '}
                    <span className="whitespace-nowrap">
                      − <Money cents={month.outflow} />
                    </span>
                  </span>
                </div>
                <div className="ml-auto flex shrink-0 flex-col items-end gap-0.5">
                  <AmountText cents={month.net} showSign className="fc-text-label" />
                  <span className="fc-text-caption text-fc-text-3 fc-tabular">
                    acum. <Money cents={month.cumulative} />
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </GlassCard>
    </Section>
  )
}

export function CategorySection({ categories }: { categories: CategoryBreakdown }) {
  const peak = Math.max(1, ...categories.lines.map((line) => line.total))
  return (
    <Section title="Categorias" hint="Visão de consumo: compras pela data, inclusive no cartão">
      {categories.lines.length === 0 ? (
        <EmptyState title="Nenhum consumo neste período" />
      ) : (
        <GlassCard className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <AmountText cents={categories.total} tone="neutral" />
            <span className="fc-text-sub text-fc-text-2">
              <Sensitive>{trend(categories.deltaPct)}</Sensitive>
            </span>
          </div>
          <BarList
            rows={categories.lines.map((line) => ({
              key: line.key,
              label: line.name,
              cents: line.total,
              ratio: line.total / peak,
              detail: `${Math.round(line.share * 100)}% · ${trend(line.deltaPct)}`,
              colorKey: categoryColorKey(line),
            }))}
          />
        </GlassCard>
      )}
    </Section>
  )
}

export function NatureSection({ nature }: { nature: NatureSplit }) {
  return (
    <Section title="Obrigatório, necessário e desejo" hint="Pela natureza de cada categoria">
      {nature.parts.every((part) => part.count === 0) ? (
        <EmptyState title="Nenhum consumo neste período" />
      ) : (
        <GlassCard>
          <StackedBar
            parts={nature.parts
              .filter((part) => part.count > 0)
              .map((part) => ({
                key: part.key,
                label: part.name,
                value: part.total,
                colorKey: NATURE_COLORS[part.key],
              }))}
          />
        </GlassCard>
      )}
    </Section>
  )
}

export function InterestSection({ interest }: { interest: InterestReport }) {
  const originPeak = Math.max(1, ...interest.byOrigin.map((origin) => origin.total))
  const monthPeak = Math.max(1, ...interest.byMonth.map((month) => month.total))
  return (
    <Section title="Juros pagos" hint="Juros, IOF, tarifas, anuidade e multas">
      {interest.byOrigin.length === 0 ? (
        <EmptyState title="Nenhum juro ou tarifa neste período" />
      ) : (
        <GlassCard className="flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            <AmountText cents={interest.total} tone="out" />
            <span className="fc-text-sub text-fc-text-2">
              <Sensitive>{trend(interest.deltaPct)}</Sensitive>
            </span>
          </div>
          <BarList
            rows={interest.byOrigin.map((origin) => ({
              key: origin.key,
              label: origin.name,
              cents: origin.total,
              ratio: origin.total / originPeak,
              detail: `${Math.round(origin.share * 100)}% do total`,
              colorKey: ORIGIN_COLORS[origin.key],
            }))}
          />
          {interest.byMonth.length > 1 ? (
            <div className="flex flex-col gap-3">
              <h3 className="fc-text-caption text-fc-text-2 uppercase">Por mês</h3>
              <BarList
                tone="iris"
                rows={interest.byMonth.map((month) => ({
                  key: month.month,
                  label: shortMonth(month.month),
                  cents: month.total,
                  ratio: month.total / monthPeak,
                }))}
              />
            </div>
          ) : null}
        </GlassCard>
      )}
    </Section>
  )
}
