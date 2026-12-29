import { Sensitive } from '@/components/fc/privacy/sensitive'
import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChartColumn } from 'lucide-react'

import { AmountText, CategoryIcon, EmptyState, GlassCard, ListRow } from '@/components/fc'
import {
  BarList,
  Columns,
  Donut,
  InsightCard,
  MonthBars,
  RefundsNote,
  Section,
  StackedBar,
  Stat,
  categoryColorKey,
} from '@/components/insights'
import { PeriodNav } from '@/components/insights/period-nav'
import { TxnRow } from '@/components/insights/txn-row'
import { ScreenHeader } from '@/components/shell'
import { formatAmountText } from '@/components/fc/lib/amount'
import { monthBounds, monthLabel, shiftMonth, todayInBusinessZone } from '@/lib/period'
import { cn } from '@/lib/utils'
import { validateSession } from '@/server/auth'
import { getFinancialReport } from '@/server/modules/reports/service'

export const metadata: Metadata = { title: 'Análise' }

const PERIODS = [
  { key: '12m', label: '12 meses', months: 12 },
  { key: '6m', label: '6 meses', months: 6 },
  { key: '3m', label: '3 meses', months: 3 },
  { key: 'mes', label: 'Este mês', months: 1 },
] as const

const NATURE_COLORS: Record<string, string> = {
  MUST: 'cat-6',
  NEED: 'cat-1',
  WANT: 'cat-4',
  NONE: 'cat-10',
}
const NATURE_HINTS: Record<string, string> = {
  MUST: 'moradia, dívidas, impostos',
  NEED: 'mercado, transporte, saúde',
  WANT: 'lazer, compras, comida fora',
}

/**
 * Mais > Análise: o retrato completo do período e o diagnóstico (onde o dinheiro escapa e o que
 * fazer). Server Component fino sobre o módulo de relatórios; o período vem da URL (`?p=`).
 */
export default async function AnalisePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string }>
}) {
  const session = await validateSession()
  if (!session) redirect('/login')

  const { p } = await searchParams
  const period = PERIODS.find((option) => option.key === p) ?? PERIODS[0]
  const month = todayInBusinessZone().slice(0, 7)
  const range = {
    from: `${shiftMonth(month, -(period.months - 1))}-01`,
    to: monthBounds(month).to,
  }
  const report = await getFinancialReport(session.userId, range)
  const { totals } = report
  const months = Math.max(1, report.byMonth.filter((point) => point.count > 0).length)

  const periodSwitch = (
    <PeriodNav activeKey={period.key}>
      {PERIODS.map((option) => (
        <Link
          key={option.key}
          href={option.key === '12m' ? '/mais/analise' : `/mais/analise?p=${option.key}`}
          aria-current={option.key === period.key ? 'page' : undefined}
          className={cn(
            'fc-text-label rounded-fc-pill focus-visible:outline-fc-iris min-h-fc-touch inline-flex shrink-0 items-center border px-4 outline-none focus-visible:outline-2 focus-visible:outline-offset-2',
            option.key === period.key
              ? 'border-fc-iris bg-fc-iris-soft text-fc-text'
              : 'border-fc-rim bg-fc-glass text-fc-text-2',
          )}
        >
          {option.label}
        </Link>
      ))}
    </PeriodNav>
  )

  if (totals.count === 0) {
    return (
      <>
        <ScreenHeader title="Análise" />
        <div className="flex flex-col gap-4">
          {periodSwitch}
          <EmptyState
            icon={<ChartColumn />}
            title="Sem lançamentos neste período"
            description="Escolha um período maior ou envie um extrato pelo Claude."
          />
        </div>
      </>
    )
  }

  const categoryPeak = Math.max(1, report.byCategory[0]?.total ?? 1)
  const donutSlices = [
    ...report.byCategory.slice(0, 7).map((slice) => ({
      key: slice.key,
      label: slice.name,
      value: slice.total,
      colorKey: categoryColorKey(slice),
    })),
    ...(report.byCategory.length > 7
      ? [
          {
            key: 'demais',
            label: 'Demais',
            value: report.byCategory.slice(7).reduce((sum, slice) => sum + slice.total, 0),
            colorKey: 'cat-10',
          },
        ]
      : []),
  ]

  return (
    <>
      <ScreenHeader title="Análise" />
      <div className="flex flex-col gap-6">
        {periodSwitch}

        <GlassCard as="section" variant="strong" padding="lg" className="flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            <span className="fc-text-caption text-fc-text-2 uppercase">
              {monthLabel(range.from.slice(0, 7), { short: true })} de {range.from.slice(0, 4)} a{' '}
              {monthLabel(month, { short: true })} de {month.slice(0, 4)} · resultado
            </span>
            <AmountText cents={totals.net} size="hero" showSign animate />
            <p className="fc-text-sub text-fc-text-2">
              <Sensitive>
                {totals.savingsRate === null
                  ? 'Sem renda registrada no período.'
                  : totals.net < 0
                    ? `Para cada R$\u00a0100 que entraram, saíram R$\u00a0${Math.round((1 - totals.savingsRate) * 100)}.`
                    : `Sobraram ${Math.round(totals.savingsRate * 100)}% do que entrou.`}
              </Sensitive>
            </p>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="flex flex-wrap gap-4">
              <Stat label="Renda" cents={totals.income} tone="in" />
              <Stat label="Gastos" cents={totals.expense} />
            </div>
            <div className="flex flex-wrap gap-4">
              <Stat
                label="Gasto médio por mês"
                cents={totals.averageMonthlyExpense}
                hint={`${months} ${months === 1 ? 'mês' : 'meses'} com movimento`}
              />
              <Stat
                label="Renda média por mês"
                cents={totals.averageMonthlyIncome}
                tone="in"
                hint={`${totals.count} lançamentos`}
              />
            </div>
          </div>
          <RefundsNote cents={totals.refunds} />
        </GlassCard>

        <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
          <Section
            title="Onde você está errando"
            hint="Achados calculados sobre os seus lançamentos, do mais grave ao mais leve"
          >
            {report.insights.length > 0 ? (
              <div className="flex flex-col gap-3">
                {report.insights.map((insight) => (
                  <InsightCard key={insight.id} insight={insight} />
                ))}
              </div>
            ) : (
              <EmptyState title="Nada fora do lugar neste período" />
            )}
          </Section>

          <div className="flex min-w-0 flex-col gap-6">
            {report.byMonth.length > 1 ? (
              <Section title="Mês a mês" hint="O que entrou contra o que saiu">
                <GlassCard>
                  <MonthBars points={report.byMonth} current={month} />
                </GlassCard>
              </Section>
            ) : null}

            <Section title="Essencial x desejo" hint="A referência saudável é até 30% em desejos">
              <GlassCard>
                <StackedBar
                  parts={['MUST', 'NEED', 'WANT', 'NONE']
                    .map((key) => report.byNature.find((item) => item.key === key))
                    .filter((item) => item !== undefined)
                    .map((item) => ({
                      key: item.key,
                      label: item.name,
                      value: item.total,
                      colorKey: NATURE_COLORS[item.key],
                      hint: NATURE_HINTS[item.key],
                    }))}
                />
              </GlassCard>
            </Section>
          </div>
        </div>

        <Section title="Categorias" hint="Do maior gasto ao menor, com a média mensal">
          <GlassCard className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-10">
            <div className="flex justify-center lg:sticky lg:top-6">
              <Donut slices={donutSlices}>
                <div className="flex flex-col items-center">
                  <span className="fc-text-caption text-fc-text-2 uppercase">Gastos</span>
                  <AmountText cents={totals.expense} tone="neutral" className="fc-text-label" />
                </div>
              </Donut>
            </div>
            <div className="min-w-0 flex-1">
              <BarList
                rows={report.byCategory.map((slice) => ({
                  key: slice.key,
                  label: slice.name,
                  cents: slice.total,
                  ratio: slice.total / categoryPeak,
                  detail: `${Math.round(slice.share * 100)}% · ${formatAmountText(Math.round(slice.total / months))} por mês · ${slice.count} lançamentos`,
                  colorKey: categoryColorKey(slice),
                  leading: (
                    <CategoryIcon
                      icon={slice.icon ?? undefined}
                      colorKey={categoryColorKey(slice)}
                      size="sm"
                    />
                  ),
                }))}
              />
            </div>
          </GlassCard>
        </Section>

        <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
          <Section title="Onde você mais gasta" hint="Somado por estabelecimento ou descrição">
            <GlassCard padding="none" className="px-4 py-1">
              {report.topMerchants.slice(0, 10).map((merchant) => (
                <ListRow
                  key={merchant.name}
                  wrap
                  title={merchant.name}
                  subtitle={`${merchant.count}x · média ${formatAmountText(merchant.average)}${merchant.category ? ` · ${merchant.category}` : ''}`}
                  trailing={
                    <AmountText cents={merchant.total} tone="neutral" className="fc-text-label" />
                  }
                />
              ))}
            </GlassCard>
          </Section>

          <Section
            title="Gastos formiga"
            hint="Pequenos (até R$ 50 por vez) e repetidos: os mais fáceis de cortar"
          >
            {report.frequentSmall.length > 0 ? (
              <GlassCard padding="none" className="px-4 py-1">
                {report.frequentSmall.map((merchant) => (
                  <ListRow
                    key={merchant.name}
                    wrap
                    title={merchant.name}
                    subtitle={`${merchant.count} vezes · ${formatAmountText(merchant.average)} em média`}
                    trailing={
                      <AmountText cents={merchant.total} tone="neutral" className="fc-text-label" />
                    }
                  />
                ))}
              </GlassCard>
            ) : (
              <EmptyState title="Nenhum hábito pequeno e repetido neste período" />
            )}
          </Section>

          <Section title="Maiores gastos" hint="Os lançamentos mais pesados do período">
            <GlassCard padding="none" className="px-4 py-1">
              {report.biggest.map((line) => (
                <TxnRow key={line.id} line={line} showDate />
              ))}
            </GlassCard>
          </Section>

          <div className="flex min-w-0 flex-col gap-6">
            <Section title="De onde vem a renda">
              <GlassCard>
                <BarList
                  tone="in"
                  rows={report.incomeBySource.map((item) => ({
                    key: item.key,
                    label: item.name,
                    cents: item.total,
                    ratio: item.share,
                    detail: `${Math.round(item.share * 100)}% da renda · ${item.count} recebimentos`,
                  }))}
                />
              </GlassCard>
            </Section>

            <Section title="Como você paga">
              <GlassCard>
                <StackedBar
                  parts={report.byMethod.map((item, index) => ({
                    key: item.key,
                    label: item.name,
                    value: item.total,
                    colorKey: ['cat-5', 'cat-2', 'cat-8', 'cat-10'][index] ?? 'cat-10',
                  }))}
                />
              </GlassCard>
            </Section>

            <Section title="Dia da semana" hint="Em que dias o dinheiro mais sai">
              <GlassCard>
                <Columns
                  items={report.byWeekday.map((item) => ({
                    key: item.key,
                    label: item.name,
                    value: item.total,
                  }))}
                />
              </GlassCard>
            </Section>

            <Section title="Por conta">
              <GlassCard>
                <BarList
                  tone="iris"
                  rows={report.byAccount.map((item) => ({
                    key: item.key,
                    label: item.name,
                    cents: item.total,
                    ratio: item.total / Math.max(1, report.byAccount[0]?.total ?? 1),
                    detail: `${Math.round(item.share * 100)}% dos gastos · ${item.count} lançamentos`,
                  }))}
                />
              </GlassCard>
            </Section>
          </div>
        </div>
      </div>
    </>
  )
}
