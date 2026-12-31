import { Money, Sensitive } from '@/components/fc/privacy/sensitive'
import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChartColumn, Sparkles, Sun } from 'lucide-react'

import {
  AmountText,
  Banner,
  Button,
  CategoryIcon,
  EmptyState,
  GlassCard,
  ProgressBar,
} from '@/components/fc'
import {
  BarList,
  InsightCard,
  MonthBars,
  RefundsNote,
  Section,
  Stat,
  categoryColorKey,
} from '@/components/insights'
import { TxnRow } from '@/components/insights/txn-row'
import { ScreenHeader } from '@/components/shell'
import { formatAmountText } from '@/components/fc/lib/amount'
import { capitalize, monthBounds, monthLabel, shiftMonth, todayInBusinessZone } from '@/lib/period'
import { getRitual } from '@/server/modules/ritual/application/get-ritual'
import { getRitualRepository } from '@/server/modules/ritual/infra/default-deps'
import { validateSession } from '@/server/auth'
import { calendarDayInZone, getAvailable } from '@/server/modules/budget'
import { getAvailableDeps } from '@/server/modules/budget/infra/default-deps'
import { toTxnLine } from '@/server/modules/reports'
import { getFinancialReport, listReportTxns } from '@/server/modules/reports/service'
import { getTransportOverview } from '@/server/modules/transport'
import { getTransportDeps } from '@/server/modules/transport/infra/default-deps'

import { AvailablePanel } from './_components/available-panel'
import { RitualCard } from './_components/ritual-card'
import { TransportCard } from './_components/transport-card'

export const metadata: Metadata = { title: 'Hoje' }

/** Falha da engine omite só o painel do Disponível. Registra apenas o nome do erro. */
async function loadAvailable(userId: string) {
  try {
    const today = calendarDayInZone(new Date())
    return await getAvailable(userId, { today }, getAvailableDeps())
  } catch (error) {
    console.error('[hoje] disponível falhou:', error instanceof Error ? error.name : 'unknown')
    return null
  }
}

/** Falha só omite o cartão de transporte. */
async function loadTransport(userId: string) {
  try {
    const today = calendarDayInZone(new Date())
    return await getTransportOverview(userId, { today }, getTransportDeps())
  } catch (error) {
    console.error('[hoje] transporte falhou:', error instanceof Error ? error.name : 'unknown')
    return null
  }
}

/** Falha só omite o cartão do ritual. */
async function loadRitual(userId: string) {
  try {
    return await getRitual(
      userId,
      { now: new Date(), dayOf: todayInBusinessZone },
      getRitualRepository(),
    )
  } catch (error) {
    console.error('[hoje] ritual falhou:', error instanceof Error ? error.name : 'unknown')
    return null
  }
}

/**
 * Hoje: quanto posso gastar e o que vence (engine Disponível, FC2-F3-04), seguido da análise do
 * mês (módulo de relatórios, ADR-033). Server Component fino: nenhum número é calculado aqui.
 */
export default async function HojePage() {
  const session = await validateSession()
  if (!session) redirect('/login')

  const today = todayInBusinessZone()
  const month = today.slice(0, 7)
  const bounds = monthBounds(month)
  const [available, transport, ritual, monthReport, yearReport, around] = await Promise.all([
    loadAvailable(session.userId),
    loadTransport(session.userId),
    loadRitual(session.userId),
    getFinancialReport(session.userId, bounds),
    getFinancialReport(session.userId, { from: `${shiftMonth(month, -11)}-01`, to: bounds.to }),
    listReportTxns(session.userId, {
      from: `${shiftMonth(month, -1)}-01`,
      to: monthBounds(shiftMonth(month, 1)).to,
    }),
  ])

  // Sem nenhum lançamento, o cartão de transporte só aparece quando já há teto.
  const empty = yearReport.totals.count === 0
  const transportCard =
    transport && (!empty || transport.limitCents !== null) ? (
      <TransportCard overview={transport} />
    ) : null
  const availablePanel = available ? (
    <AvailablePanel view={available} transport={transportCard} />
  ) : (
    <div className="flex flex-col gap-6">
      <Banner tone="pend" title="Disponível indisponível agora">
        Não foi possível calcular quanto você pode gastar. Recarregue a página em instantes.
      </Banner>
      {transportCard}
    </div>
  )

  if (empty) {
    return (
      <>
        <ScreenHeader title="Hoje" />
        {availablePanel}
        <EmptyState
          className="mt-6"
          icon={<Sun />}
          title="Nenhum lançamento ainda"
          description="Conecte o Claude em Mais > Integrações e envie um extrato ou fatura: os ganhos e gastos aparecem aqui."
        />
      </>
    )
  }

  const { totals } = monthReport
  const typical = yearReport.totals.typicalMonthlyExpense
  const overTypical = typical > 0 ? totals.expense / typical - 1 : 0
  const spentRatio = totals.income > 0 ? totals.expense / totals.income : totals.expense > 0 ? 1 : 0
  const visible = around.filter((txn) => !txn.excludeFromBudget)
  const recent = visible
    .filter((txn) => txn.status !== 'PLANNED' && txn.date.toISOString().slice(0, 10) <= today)
    .slice(-6)
    .reverse()
    .map(toTxnLine)
  const upcoming = visible
    .filter((txn) => txn.status === 'PLANNED' || txn.status === 'PENDING')
    .slice(0, 8)
    .map(toTxnLine)
  const upcomingNet = upcoming.reduce((sum, line) => sum + line.amount, 0)
  const topCategories = monthReport.byCategory.slice(0, 5)

  return (
    <>
      <ScreenHeader
        title="Hoje"
        actions={
          <Button asChild variant="glass" size="icon">
            <Link href="/mais/analise" aria-label="Análise completa">
              <ChartColumn aria-hidden="true" className="size-5" />
            </Link>
          </Button>
        }
      />

      {availablePanel}
      {ritual ? <RitualCard ritual={ritual} /> : null}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:block lg:columns-2 lg:[&>*>*]:mb-6 lg:[&>*>*]:break-inside-avoid">
        <div className="flex min-w-0 flex-col gap-6 lg:contents">
          <GlassCard as="section" variant="strong" padding="lg" className="flex flex-col gap-5">
            <div className="flex flex-col gap-1">
              <span className="fc-text-caption text-fc-text-2 uppercase">
                {capitalize(monthLabel(month, { year: true }))} · saldo do mês
              </span>
              <AmountText cents={totals.net} showSign />
              <p className="fc-text-sub text-fc-text-2">
                {totals.net < 0 ? 'Você gastou ' : 'Até aqui sobraram '}
                <Money cents={Math.abs(totals.net)} />
                {totals.net < 0 ? ' a mais do que entrou neste mês.' : ' do que entrou neste mês.'}
              </p>
            </div>

            <div className="flex flex-wrap gap-4">
              <Stat label="Renda" cents={totals.income} tone="in" />
              <Stat label="Gastos" cents={totals.expense} tone="neutral" />
            </div>
            <RefundsNote cents={totals.refunds} />

            <div className="flex flex-col gap-2">
              <ProgressBar
                value={spentRatio}
                tone={spentRatio > 1 ? 'out' : spentRatio > 0.85 ? 'pend' : 'iris'}
                label="Quanto da renda do mês já foi gasto"
              />
              <p className="fc-text-sub text-fc-text-2">
                <Sensitive>
                  {totals.income > 0
                    ? `${Math.round(spentRatio * 100)}% da renda do mês já saiu.`
                    : 'Ainda não entrou renda neste mês.'}
                  {typical > 0 && Math.abs(overTypical) >= 0.1
                    ? ` Seu mês típico custa ${formatAmountText(typical)}: este está ${Math.round(Math.abs(overTypical) * 100)}% ${overTypical > 0 ? 'acima' : 'abaixo'}.`
                    : ''}
                </Sensitive>
              </p>
            </div>
          </GlassCard>

          {yearReport.insights.length > 0 ? (
            <Section
              title="O que precisa de atenção"
              hint="Diagnóstico dos últimos 12 meses"
              href="/mais/analise"
              hrefLabel="Análise completa"
            >
              <div className="flex flex-col gap-3">
                {yearReport.insights.slice(0, 3).map((insight) => (
                  <InsightCard key={insight.id} insight={insight} />
                ))}
              </div>
            </Section>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-6 lg:contents">
          <Section title="Últimos 12 meses" href="/mais/analise" hrefLabel="Detalhar">
            <GlassCard>
              <MonthBars points={yearReport.byMonth} current={month} />
            </GlassCard>
          </Section>

          {topCategories.length > 0 ? (
            <Section title="Para onde foi o dinheiro" hint={capitalize(monthLabel(month))}>
              <GlassCard>
                <BarList
                  rows={topCategories.map((slice) => ({
                    key: slice.key,
                    label: slice.name,
                    cents: slice.total,
                    ratio: slice.total / Math.max(1, topCategories[0]!.total),
                    detail: `${Math.round(slice.share * 100)}% do mês · ${slice.count} lançamentos`,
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
              </GlassCard>
            </Section>
          ) : null}

          {upcoming.length > 0 ? (
            <Section
              title="A caminho"
              hint={`Previsto e a confirmar: ${formatAmountText(upcomingNet)} no saldo`}
            >
              <GlassCard padding="none" className="px-4 py-1">
                {upcoming.map((line) => (
                  <TxnRow key={line.id} line={line} showDate />
                ))}
              </GlassCard>
            </Section>
          ) : null}

          <Section title="Últimos lançamentos" href="/lancamentos">
            {recent.length > 0 ? (
              <GlassCard padding="none" className="px-4 py-1">
                {recent.map((line) => (
                  <TxnRow key={line.id} line={line} showDate />
                ))}
              </GlassCard>
            ) : (
              <EmptyState icon={<Sparkles />} title="Nada por aqui neste período" />
            )}
          </Section>
        </div>
      </div>
    </>
  )
}
