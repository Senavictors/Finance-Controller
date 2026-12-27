'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { ReceiptText, Search } from 'lucide-react'

import { AmountText, Chip, EmptyState, GlassCard, toast } from '@/components/fc'
import { TxnRow } from '@/components/insights/txn-row'
import { capitalize, dayLabel } from '@/lib/period'
import type { TxnLine } from '@/server/modules/reports'

import type { CategoryChoice } from './txn-edit'
import { TxnEditSheet, type TxnEditTarget } from './txn-edit-sheet'
import { deletionSubject, filterLines, groupByDay, type TxnFilter } from './txn-list'
import { useDeferredDelete } from './use-deferred-delete'

const FILTERS: ReadonlyArray<{ key: TxnFilter; label: string }> = [
  { key: 'all', label: 'Tudo' },
  { key: 'out', label: 'Gastos' },
  { key: 'income', label: 'Renda' },
  { key: 'refunds', label: 'Estornos e reembolsos' },
  { key: 'open', label: 'A confirmar' },
]

/**
 * Lista do mês agrupada por dia, com busca por texto e filtro rápido (tudo no cliente).
 * Tocar numa linha abre o sheet de edição.
 */
export function TxnListView({
  lines,
  categories,
}: {
  lines: TxnLine[]
  categories: readonly CategoryChoice[]
}) {
  const router = useRouter()
  const { hidden, remove } = useDeferredDelete()
  const [editing, setEditing] = React.useState<TxnEditTarget | null>(null)
  // Só fecha o sheet que originou a ação (um salvamento lento não fecha o próximo).
  const close = (session: number) =>
    setEditing((current) => (current?.session === session ? { ...current, open: false } : current))
  const open = (id: string) =>
    setEditing((current) => ({ id, session: (current?.session ?? 0) + 1, open: true }))
  const present = React.useMemo(
    () => (hidden.size > 0 ? lines.filter((line) => !hidden.has(line.id)) : lines),
    [lines, hidden],
  )

  const [filter, setFilter] = React.useState<TxnFilter>('all')
  const [query, setQuery] = React.useState('')
  const deferredQuery = React.useDeferredValue(query)

  const visible = React.useMemo(
    () => filterLines(present, filter, deferredQuery),
    [present, filter, deferredQuery],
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
            className="[&>button]:min-w-fc-touch shrink-0 [&>button]:justify-center"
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
            present.length === 0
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
                  <TxnRow key={line.id} line={line} onPress={() => open(line.id)} />
                ))}
              </GlassCard>
            </section>
          ))}
        </>
      )}

      <TxnEditSheet
        target={editing}
        categories={categories}
        onClose={close}
        onOpenTxn={open}
        onLinked={(message) => {
          toast({ tone: 'success', message })
          router.refresh()
        }}
        onSaved={(session) => {
          close(session)
          toast({ tone: 'success', message: 'Lançamento atualizado' })
          router.refresh()
        }}
        onDelete={(id, session) => {
          close(session)
          const line = lines.find((item) => item.id === id)
          remove(id, line ? deletionSubject(line) : undefined)
        }}
      />
    </div>
  )
}
