import { AmountText, CategoryIcon, ListRow, RefundTag, type RefundTagLabel } from '@/components/fc'
import { Money } from '@/components/fc/privacy/sensitive'
import { shortDay } from '@/lib/period'
import type { TxnLine } from '@/server/modules/reports'

const STATUS_LABEL: Partial<Record<TxnLine['status'], string>> = {
  PENDING: 'A confirmar',
  PLANNED: 'Previsto',
}

const ROLE_LABEL = { estorno: 'Estorno', reembolso: 'Reembolso' } as const
const SITUATION_LABEL = {
  estornado: 'Estornado',
  'estornado-em-parte': 'Estornado em parte',
} as const

function tagOf(line: TxnLine): RefundTagLabel | null {
  if (line.role) return ROLE_LABEL[line.role]
  return line.refundStatus ? SITUATION_LABEL[line.refundStatus.situation] : null
}

/** Linha de lançamento (sem vidro próprio: vai dentro de um único `GlassCard`). */
export function TxnRow({
  line,
  showDate = false,
  onPress,
}: {
  line: TxnLine
  showDate?: boolean
  /** Quando presente, a linha vira um botão. */
  onPress?: () => void
}) {
  const status = STATUS_LABEL[line.status]
  const tag = tagOf(line)
  const returned = line.refundStatus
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
      onPress={onPress}
      leading={<CategoryIcon icon={line.icon ?? undefined} colorKey={line.colorKey} />}
      title={line.description}
      subtitle={subtitle}
      tag={tag ? <RefundTag label={tag} /> : null}
      detail={
        returned?.situation === 'estornado-em-parte' ? (
          <>
            voltou <Money cents={returned.returnedCents} /> · ficou{' '}
            <Money cents={returned.remainingCents} />
          </>
        ) : null
      }
      trailing={
        <>
          {returned ? <span className="sr-only">Valor estornado: </span> : null}
          <AmountText
            cents={line.amount}
            // Só renda é verde: estorno e reembolso têm cor própria.
            tone={status ? 'pend' : line.refund ? 'info' : line.income ? 'in' : 'neutral'}
            showSign={line.amount > 0}
            className={returned ? 'fc-text-label line-through' : 'fc-text-label'}
          />
        </>
      }
    />
  )
}
