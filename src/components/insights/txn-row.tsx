import { AmountText, CategoryIcon, ListRow } from '@/components/fc'
import { shortDay } from '@/lib/period'
import type { TxnLine } from '@/server/modules/reports'

const STATUS_LABEL: Partial<Record<TxnLine['status'], string>> = {
  PENDING: 'A confirmar',
  PLANNED: 'Previsto',
}

/** Linha de lançamento (sem vidro próprio: vai dentro de um único `GlassCard`). */
export function TxnRow({ line, showDate = false }: { line: TxnLine; showDate?: boolean }) {
  const status = STATUS_LABEL[line.status]
  const subtitle = [
    status,
    showDate ? shortDay(line.date) : null,
    line.category ?? 'Sem categoria',
    line.account,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <ListRow
      leading={<CategoryIcon icon={line.icon ?? undefined} colorKey={line.colorKey} />}
      title={line.description}
      subtitle={subtitle}
      trailing={
        <AmountText
          cents={line.amount}
          tone={status ? 'pend' : line.amount > 0 ? 'in' : 'neutral'}
          showSign={line.amount > 0}
          className="fc-text-label"
        />
      }
    />
  )
}
