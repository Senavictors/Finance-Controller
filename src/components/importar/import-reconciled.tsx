import { AmountText, Chip, GlassCard } from '@/components/fc'

import type { ImportPeriodEntry } from './api-types'
import { formatDay, plural } from './import-messages'

/** Itens do arquivo que caem em período já conferido (FC2-EX-19). */
export function ImportReconciled({
  entries,
  total = entries.length,
  allowed,
  disabled,
  onToggle,
}: {
  entries: ImportPeriodEntry[]
  total?: number
  allowed: boolean
  disabled: boolean
  onToggle: () => void
}) {
  if (entries.length === 0) return null
  return (
    <GlassCard padding="sm" className="flex flex-col gap-2">
      <p className="fc-text-label text-fc-text">
        {plural(total, 'item em período conferido', 'itens em período conferido')}{' '}
        {allowed ? '(vão entrar)' : '(não entram)'}
      </p>
      <ul>
        {entries.map((entry) => (
          <li
            key={entry.externalId}
            className="border-fc-divider flex min-w-0 items-start justify-between gap-3 border-t py-3"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <p className="fc-text-body text-fc-text break-words">{entry.description}</p>
              <p className="fc-text-sub text-fc-text-2">
                {formatDay(entry.date)} · {entry.account}, conferida até{' '}
                {formatDay(entry.reconciledUntil)}
                {entry.needsForce ? ' · já existe: marque também em duplicados' : ''}
              </p>
            </div>
            <AmountText cents={entry.amountCents} />
          </li>
        ))}
      </ul>
      {total > entries.length ? (
        <p className="fc-text-sub text-fc-text-2">
          Mostrando {entries.length} de {total}.
        </p>
      ) : null}
      <div>
        <Chip selected={allowed} disabled={disabled} onPress={onToggle}>
          Gravar mesmo assim
        </Chip>
      </div>
      {allowed ? (
        <p className="fc-text-sub text-fc-text-2">Depois de importar, refaça a conferência.</p>
      ) : null}
    </GlassCard>
  )
}
