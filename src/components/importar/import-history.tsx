import { History } from 'lucide-react'

import { Chip, EmptyState, GlassCard, ListRow } from '@/components/fc'
import { todayInBusinessZone } from '@/lib/period'

import type { ImportHistoryEntry } from './api-types'
import { formatDay, kindLabel, plural } from './import-messages'

const STATUS_LABELS: Partial<Record<ImportHistoryEntry['status'], string>> = {
  PENDING: 'Pendente',
  FAILED: 'Falhou',
  UNDONE: 'Desfeito',
}

export function ImportHistory({ items }: { items: ImportHistoryEntry[] }) {
  return (
    <section aria-labelledby="import-history-title" className="flex flex-col gap-3">
      <h2 id="import-history-title" className="fc-text-caption text-fc-text-2 uppercase">
        Importações recentes
      </h2>
      {items.length === 0 ? (
        <EmptyState
          icon={<History />}
          title="Nada importado ainda"
          description="Os arquivos que você importar aparecem aqui."
        />
      ) : (
        <GlassCard padding="none" className="px-4 py-1">
          <ul>
            {items.map((item) => {
              const period =
                item.periodStart && item.periodEnd
                  ? `${formatDay(item.periodStart)} a ${formatDay(item.periodEnd)}`
                  : null
              const status = STATUS_LABELS[item.status]
              return (
                <li key={item.id} className="border-fc-divider border-b last:border-b-0">
                  <ListRow
                    divider={false}
                    title={kindLabel(item.kind, item.label)}
                    subtitle={
                      <>
                        <span className="block truncate">
                          {[item.accountName, period].filter(Boolean).join(' · ')}
                        </span>
                        <span className="block truncate">
                          {plural(item.newCount, 'novo', 'novos')} ·{' '}
                          {plural(item.duplicateCount, 'já existente', 'já existentes')} ·{' '}
                          {formatDay(todayInBusinessZone(new Date(item.createdAt)))}
                        </span>
                      </>
                    }
                    trailing={status ? <Chip tone="pend">{status}</Chip> : undefined}
                  />
                </li>
              )
            })}
          </ul>
        </GlassCard>
      )}
    </section>
  )
}
