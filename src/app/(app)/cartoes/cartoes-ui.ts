/** View-model puro da tela Cartões (FC2-F3-06): seleção, rótulos e percentuais. Sem I/O. */
import { refundRole } from '@/server/modules/reports/domain/refund'
import type { ProgressTone } from '@/components/fc'
import type { LedgerTxn } from '@/server/modules/ledger'
import { formatDate } from '@/lib/format'
import { shortDay } from '@/lib/period'
import type { OverviewStatement } from '@/server/modules/cards'

export interface CardOption {
  id: string
  name: string
  type: string
  isArchived: boolean
  creditLimit: number | null
  closingDay: number | null
  dueDay: number | null
}

/** Cartões ativos, na ordem recebida (a das contas). */
export function activeCards<T extends CardOption>(accounts: readonly T[]): T[] {
  return accounts.filter((account) => account.type === 'CREDIT_CARD' && !account.isArchived)
}

/** O cartão da URL ou, sem ele (ou desconhecido), o primeiro. */
export function selectCard<T extends CardOption>(
  cards: readonly T[],
  id: string | undefined,
): T | undefined {
  return cards.find((card) => card.id === id) ?? cards[0]
}

export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

export function cardHref(accountId: string, statementKey?: string): string {
  const query = new URLSearchParams({ cartao: accountId })
  if (statementKey) query.set('fatura', statementKey)
  return `/cartoes?${query.toString()}${statementKey ? '#compras' : ''}`
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10)

/** `05/11` (datas de fatura são meio-dia UTC). */
export function dayMonth(date: Date): string {
  return shortDay(isoDay(date))
}

/** `Fatura de 05/11`; com o ano quando o vencimento não é no ano de `today`. */
export function statementTitle(dueDate: Date, today: Date): string {
  const sameYear = dueDate.getUTCFullYear() === today.getUTCFullYear()
  return `Fatura de ${sameYear ? dayMonth(dueDate) : fullDay(dueDate)}`
}

/** `11/2027`. */
export function monthYear(statementKey: string): string {
  return `${statementKey.slice(5, 7)}/${statementKey.slice(0, 4)}`
}

export function fullDay(date: Date): string {
  return formatDate(date)
}

export function dueLabel(daysToDue: number): string {
  if (daysToDue === 0) return 'vence hoje'
  const days = Math.abs(daysToDue)
  const unit = days === 1 ? 'dia' : 'dias'
  return daysToDue > 0 ? `vence em ${days} ${unit}` : `venceu há ${days} ${unit}`
}

export type StatusTone = 'neutral' | 'pend' | 'in' | 'info'

export interface StatementBadge {
  label: string
  tone: StatusTone
  /** "vence em N dias" etc.; `null` quando não há nada a pagar. */
  due: string | null
  dueLate: boolean
}

export function statementBadge(
  statement: Pick<OverviewStatement, 'status' | 'daysToDue' | 'paid' | 'total'>,
): StatementBadge {
  if (statement.status === 'PAID') {
    const nothingToPay = statement.paid === 0 && statement.total <= 0
    return {
      label: nothingToPay ? 'sem valor a pagar' : 'paga',
      tone: nothingToPay ? 'neutral' : 'in',
      due: null,
      dueLate: false,
    }
  }
  const labels = { OPEN: 'aberta', CLOSED: 'fechada', OVERDUE: 'vencida' } as const
  const tones = { OPEN: 'info', CLOSED: 'pend', OVERDUE: 'pend' } as const
  return {
    label: labels[statement.status],
    tone: tones[statement.status],
    due: dueLabel(statement.daysToDue),
    dueLate: statement.daysToDue < 0,
  }
}

/** Percentual do limite usado, inteiro, limitado a 100 (o excedente aparece à parte). */
export function limitPercent(used: number, limit: number): number {
  if (limit <= 0) return used > 0 ? 100 : 0
  return Math.min(100, Math.round((Math.max(0, used) / limit) * 100))
}

export function limitTone(percent: number): ProgressTone {
  if (percent > 100) return 'out'
  return percent >= 85 ? 'pend' : 'iris'
}

export interface EntryView {
  id: string
  title: string
  subtitle: string
  /** Valor exibido: cobrança positiva; estorno, crédito e pagamento positivos em tom `in`. */
  cents: number
  tone: 'neutral' | 'in' | 'out' | 'info'
  showSign: boolean
}

export function entryView(
  txn: Pick<
    LedgerTxn,
    | 'id'
    | 'date'
    | 'description'
    | 'amount'
    | 'kind'
    | 'refundOfId'
    | 'occurrenceKey'
    | 'status'
    | 'tags'
  >,
  installment: { number: number; count: number } | null,
): EntryView {
  const credit = txn.amount > 0
  // Regra única dos relatórios; `reembolso` quando veio por Pix de outra pessoa.
  const role = refundRole({ ...txn, account: { type: 'CREDIT_CARD' } })
  const note =
    txn.kind === 'CARD_PAYMENT'
      ? 'Pagamento'
      : txn.occurrenceKey?.startsWith('advance:')
        ? 'Desconto de antecipação'
        : role === 'reembolso'
          ? 'Reembolso'
          : role === 'estorno' || txn.refundOfId
            ? 'Estorno'
            : credit
              ? 'Crédito'
              : txn.kind === 'FEE'
                ? 'Tarifa'
                : txn.kind === 'INTEREST'
                  ? 'Juros'
                  : null
  const subtitle = [
    dayMonth(txn.date),
    installment ? `parcela ${installment.number}/${installment.count}` : null,
    note,
    txn.status === 'PLANNED' ? 'Previsto' : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return {
    id: txn.id,
    title: txn.description,
    subtitle,
    cents: credit ? txn.amount : -txn.amount,
    // Estorno não é renda: cor própria (FC2-EX-22).
    tone: note === 'Estorno' || note === 'Reembolso' ? 'info' : credit ? 'in' : 'neutral',
    showSign: credit,
  }
}
