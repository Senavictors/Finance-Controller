import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronLeft, ChevronRight } from 'lucide-react'

import { Button, GlassCard } from '@/components/fc'
import { RefundsNote, Stat } from '@/components/insights'
import { ScreenHeader } from '@/components/shell'
import {
  capitalize,
  isMonthKey,
  monthBounds,
  monthLabel,
  shiftMonth,
  todayInBusinessZone,
} from '@/lib/period'
import { validateSession } from '@/server/auth'
import { listCategoryTree } from '@/server/modules/categories/application/list-category-tree'
import { prismaCategoryRepository } from '@/server/modules/categories/infra/default-repository'
import { analyze, toTxnLine } from '@/server/modules/reports'
import { listReportTxns } from '@/server/modules/reports/service'
import { getReviewService } from '@/server/modules/review/service'

import { ReviewTabs } from './review-tabs'
import { TxnListView } from './txn-list-view'

export const metadata: Metadata = { title: 'Lançamentos' }

/** Lançamentos de um mês (`?mes=AAAA-MM`), com totais; busca e filtros rodam no cliente. */
export default async function LancamentosPage({
  searchParams,
}: {
  searchParams: Promise<{ mes?: string }>
}) {
  const session = await validateSession()
  if (!session) redirect('/login')

  const { mes } = await searchParams
  const currentMonth = todayInBusinessZone().slice(0, 7)
  const month = isMonthKey(mes) ? mes : currentMonth
  const bounds = monthBounds(month)
  // Categorias vêm junto para o sheet de edição abrir sem espera.
  const [allTxns, categories, pending] = await Promise.all([
    listReportTxns(session.userId, bounds),
    listCategoryTree(session.userId, {}, { categories: prismaCategoryRepository }),
    // O contador não pode derrubar a lista.
    getReviewService()
      .pendingCount(session.userId)
      .catch(() => 0),
  ])
  const txns = allTxns.filter((txn) => !txn.excludeFromBudget)
  const { totals } = analyze(txns, bounds)
  const lines = txns.map(toTxnLine).reverse()

  const monthLink = (target: string, label: string, icon: React.ReactNode, disabled = false) =>
    disabled ? (
      <Button variant="glass" size="icon" disabled aria-label={label}>
        {icon}
      </Button>
    ) : (
      <Button asChild variant="glass" size="icon">
        <Link href={`/lancamentos?mes=${target}`} aria-label={label}>
          {icon}
        </Link>
      </Button>
    )

  return (
    <>
      <ScreenHeader title="Lançamentos" />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <ReviewTabs active="all" pending={pending} />
        <GlassCard as="section" variant="strong" className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            {monthLink(
              shiftMonth(month, -1),
              'Mês anterior',
              <ChevronLeft aria-hidden="true" className="size-5" />,
            )}
            <h2 className="fc-text-h2 max-[24rem]:fc-text-body text-fc-text text-center">
              {capitalize(monthLabel(month, { year: true }))}
            </h2>
            {monthLink(
              shiftMonth(month, 1),
              'Próximo mês',
              <ChevronRight aria-hidden="true" className="size-5" />,
              month >= shiftMonth(currentMonth, 1),
            )}
          </div>
          <div className="flex flex-wrap gap-3">
            <Stat label="Renda" cents={totals.income} tone="in" />
            <Stat label="Gastos" cents={totals.expense} />
            <Stat label="Saldo" cents={totals.net} tone="auto" />
          </div>
          <RefundsNote cents={totals.refunds} />
        </GlassCard>

        <TxnListView lines={lines} categories={categories} />
      </div>
    </>
  )
}
