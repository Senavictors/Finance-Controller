import {
  AmountText,
  CategoryIcon,
  ListRow,
  REFUND_SITUATION_LABEL,
  RefundTag,
  ReturnedDetail,
  type RefundTagLabel,
} from '@/components/fc'
import { Money } from '@/components/fc/privacy/sensitive'
import { shortDay } from '@/lib/period'
import type { TxnLine } from '@/server/modules/reports'

const STATUS_LABEL: Partial<Record<TxnLine['status'], string>> = {
  PENDING: 'A confirmar',
  PLANNED: 'Previsto',
}

const ROLE_LABEL = { estorno: 'Estorno', reembolso: 'Reembolso' } as const

function tagOf(line: TxnLine): RefundTagLabel | null {
  if (line.role) return ROLE_LABEL[line.role]
  return line.refundStatus ? REFUND_SITUATION_LABEL[line.refundStatus.situation] : null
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
      // Sem toque não há detalhe: a própria linha precisa mostrar o texto inteiro.
      wrap={!onPress}
      leading={<CategoryIcon icon={line.icon ?? undefined} colorKey={line.colorKey} />}
      title={line.description}
      subtitle={subtitle}
      tag={tag ? <RefundTag label={tag} /> : null}
      detail={
        line.missingCents ? (
          <>
            falta ligar <Money cents={line.missingCents} />
          </>
        ) : returned?.situation === 'estornado-em-parte' ? (
          <ReturnedDetail summary={returned} />
        ) : null
      }
      trailing={
        <>
          {returned ? (
            <span className="sr-only">
              {returned.situation === 'estornado' ? 'Valor estornado: ' : 'Valor do gasto: '}
            </span>
          ) : null}
          <AmountText
            cents={line.amount}
            // Só renda é verde: estorno e reembolso têm cor própria.
            tone={status ? 'pend' : line.refund ? 'info' : line.income ? 'in' : 'neutral'}
            showSign={line.amount > 0}
            // Só o estornado por inteiro é riscado; em parte, o detalhe diz o que voltou.
            className={
              returned?.situation === 'estornado' ? 'fc-text-label line-through' : 'fc-text-label'
            }
          />
        </>
      }
    />
  )
}
