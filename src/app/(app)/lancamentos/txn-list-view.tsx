'use client'

import * as React from 'react'
import { ReceiptText, Search } from 'lucide-react'

import { AmountText, Chip, EmptyState, GlassCard } from '@/components/fc'
import { TxnRow } from '@/components/insights/txn-row'
import { capitalize, dayLabel } from '@/lib/period'
import type { TxnLine } from '@/server/modules/reports'

import { filterLines, groupByDay, type TxnFilter } from './txn-list'

const FILTERS: ReadonlyArray<{ key: TxnFilter; label: string }> = [
  { key: 'all', label: 'Tudo' },
  { key: 'out', label: 'Gastos' },
  { key: 'in', label: 'Entradas' },
  { key: 'open', label: 'A confirmar' },
]

/** Lista do mês agrupada por dia, com busca por texto e filtro rápido (tudo no cliente). */
export function TxnListView({ lines }: { lines: TxnLine[] }) {
  const [filter, setFilter] = React.useState<TxnFilter>('all')
  const [query, setQuery] = React.useState('')
  const deferredQuery = React.useDeferredValue(query)

  const visible = React.useMemo(
    () => filterLines(lines, filter, deferredQuery),
    [lines, filter, deferredQuery],
  )
  const days = React.useMemo(() => groupByDay(visible), [visible])
  const sum = visible.reduce((total, line) => total + line.amount, 0)
  const filtered = filter !== 'all' || deferredQuery.trim().length > 0

  return (
    <div className="flex flex-col gap-4">
      <label className="border-fc-rim bg-fc-glass rounded-fc-md focus-within:border-fc-iris min-h-fc-touch flex items-center gap-3 border px-4">
        <Search aria-hidden="true" className="text-fc-text-3 size-5 shrink-0" />
        <span className="sr-only">Buscar lançamento</span>
        <input
          type="search"
          inputMode="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Buscar por descrição, categoria ou conta"
          className="fc-text-body text-fc-text placeholder:text-fc-text-3 min-w-0 flex-1 py-3 outline-none"
        />
      </label>

      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filtro">
        {FILTERS.map((option) => (
          <Chip
            key={option.key}
            selected={filter === option.key}
            onPress={() => setFilter(option.key)}
            className="shrink-0"
          >
            {option.label}
          </Chip>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={<ReceiptText />}
          title="Nenhum lançamento"
          description={
            lines.length === 0
              ? 'Não há lançamentos neste mês.'
              : 'Nada combina com a busca ou o filtro.'
          }
        />
      ) : (
        <>
          <p className="fc-text-sub text-fc-text-2" aria-live="polite">
            {visible.length} {visible.length === 1 ? 'lançamento' : 'lançamentos'}
            {filtered ? (
              <>
                {' '}
                · soma <AmountText cents={sum} tone="neutral" showSign className="fc-text-sub" />
              </>
            ) : null}
          </p>
          {days.map((day) => (
            <section key={day.date} className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-3 px-1">
                <h3 className="fc-text-label text-fc-text-2">{capitalize(dayLabel(day.date))}</h3>
                <AmountText cents={day.total} tone="neutral" showSign className="fc-text-sub" />
              </div>
              <GlassCard padding="none" className="px-4 py-1">
                {day.lines.map((line) => (
                  <TxnRow key={line.id} line={line} />
                ))}
              </GlassCard>
            </section>
          ))}
        </>
      )}
    </div>
  )
}
