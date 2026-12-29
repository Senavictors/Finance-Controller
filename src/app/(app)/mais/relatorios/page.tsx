import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChartPie } from 'lucide-react'

import { EmptyState } from '@/components/fc'
import { PeriodNav } from '@/components/insights/period-nav'
import { ScreenHeader } from '@/components/shell'
import { todayInBusinessZone } from '@/lib/period'
import { cn } from '@/lib/utils'
import { validateSession } from '@/server/auth'
import {
  DEFAULT_PERIOD,
  PERIOD_OPTIONS,
  resolvePeriod,
} from '@/server/modules/reports/domain/period-options'
import { getStatements } from '@/server/modules/reports/statements-service'

import {
  CashflowSection,
  CategorySection,
  InterestSection,
  NatureSection,
} from './_components/sections'

export const metadata: Metadata = { title: 'Relatórios' }

/** Mais > Relatórios: caixa, categorias, natureza e juros pagos; o período vem da URL (`?p=`). */
export default async function RelatoriosPage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string }>
}) {
  const session = await validateSession()
  if (!session) redirect('/login')

  const { p } = await searchParams
  const today = todayInBusinessZone()
  const period = resolvePeriod(p, today)
  const report = await getStatements(session.userId, period, period.previous)
  const empty =
    report.cashflow.totals.count === 0 &&
    report.categories.lines.length === 0 &&
    report.interest.byOrigin.length === 0

  return (
    <>
      <ScreenHeader title="Relatórios" />
      <div className="flex flex-col gap-6">
        <PeriodNav activeKey={period.key}>
          {PERIOD_OPTIONS.map((option) => (
            <Link
              key={option.key}
              href={
                option.key === DEFAULT_PERIOD
                  ? '/mais/relatorios'
                  : `/mais/relatorios?p=${option.key}`
              }
              aria-current={option.key === period.key ? 'page' : undefined}
              className={cn(
                'fc-text-label rounded-fc-pill min-h-fc-touch focus-visible:outline-fc-iris inline-flex shrink-0 items-center border px-4 whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-offset-2',
                option.key === period.key
                  ? 'border-fc-iris bg-fc-iris-soft text-fc-text'
                  : 'border-fc-rim bg-fc-glass text-fc-text-2',
              )}
            >
              {option.label}
            </Link>
          ))}
        </PeriodNav>

        {empty ? (
          <EmptyState
            icon={<ChartPie />}
            title="Sem lançamentos neste período"
            description="Escolha um período maior ou envie um extrato pelo Claude."
          />
        ) : (
          <>
            <CashflowSection cashflow={report.cashflow} currentMonth={today.slice(0, 7)} />
            <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
              <CategorySection categories={report.categories} />
              <div className="flex min-w-0 flex-col gap-6">
                <NatureSection nature={report.nature} />
                <InterestSection interest={report.interest} />
              </div>
            </div>
          </>
        )}
      </div>
    </>
  )
}
