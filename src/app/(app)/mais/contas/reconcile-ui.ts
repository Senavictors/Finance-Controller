import { formatAmountText } from '@/components/fc/lib/amount'
import { parseBrlToCents } from '@/lib/money'
import type { AccountType } from '@/server/modules/accounts'
import type { ReconciliationPreview, ReconciliationStatus } from '@/server/modules/ledger'

/**
 * Apoio puro do sheet "Conferir saldo" (sem React, sem rede): sinal do saldo, corpo da
 * requisição e textos. O cálculo da diferença e do ajuste é do use-case.
 */

export interface ReconcileFormState {
  /** `AAAA-MM-DD`. */
  date: string
  /** Módulo, centavos (o campo de dinheiro não aceita negativo). */
  cents: number
  negative: boolean
  /** O usuário digitou o valor (zero é um saldo válido; campo vazio não é). */
  typed: boolean
}

export function emptyReconcileForm(today: string): ReconcileFormState {
  return { date: today, cents: 0, negative: false, typed: false }
}

/**
 * Texto cru do campo de valor: apagado ou ilegível não é zero; "0" digitado é. Filtra os mesmos
 * caracteres que o `MoneyField` descarta.
 */
export function isAmountTyped(raw: string): boolean {
  return parseBrlToCents(raw.replace(/[^\d.,]/g, '')) !== null
}

/** Saldo assinado. Cartão: o valor digitado é o devido (dívida, negativa). */
export function signedBankBalance(type: AccountType, cents: number, negative: boolean): number {
  if (cents === 0) return 0
  return type === 'CREDIT_CARD' || negative ? -cents : cents
}

/** `null` enquanto faltar data válida (não futura) ou valor. */
export function buildReconcileBody(
  type: AccountType,
  form: ReconcileFormState,
  today: string,
): { asOfDate: string; bankBalance: number } | null {
  if (!form.typed || !/^\d{4}-\d{2}-\d{2}$/.test(form.date) || form.date > today) return null
  return { asOfDate: form.date, bankBalance: signedBankBalance(type, form.cents, form.negative) }
}

export interface PreviewSummary {
  /** Saldo no app na data, como está hoje. */
  appBalance: number
  bankBalance: number
  /** Quanto falta no app para bater com o informado. */
  gap: number
  tone: 'in' | 'pend'
  actionLabel: string
  /** Texto do segundo toque. */
  confirmLabel: string
  /** Mudar o saldo pede um segundo toque. */
  needsConfirmation: boolean
  /** O que acontece com um ajuste já registrado nesta data. */
  replaceText: string | null
  /** Pendentes e previstos, que não entram na comparação. */
  pendingText: string | null
}

export function summarizePreview(preview: ReconciliationPreview): PreviewSummary {
  const gap = preview.bankBalance - preview.current
  const existing = preview.existingAdjustment
  const removes = existing !== null && preview.difference === 0 && gap !== 0
  let replaceText: string | null = null
  if (existing && gap !== 0) {
    const old = formatAmountText(existing.amount, { showSign: true })
    replaceText =
      preview.difference === 0
        ? `O ajuste desta data (${old}) será removido.`
        : `O ajuste desta data passa de ${old} para ${formatAmountText(preview.difference, { showSign: true })}.`
  }
  return {
    appBalance: preview.current,
    bankBalance: preview.bankBalance,
    gap,
    tone: gap === 0 ? 'in' : 'pend',
    actionLabel: removes
      ? 'Remover ajuste'
      : gap === 0
        ? 'Registrar conferência'
        : `Registrar ajuste de ${formatAmountText(gap, { showSign: true })}`,
    confirmLabel: removes ? 'Confirmar remoção' : 'Confirmar ajuste',
    needsConfirmation: gap !== 0,
    replaceText,
    pendingText:
      preview.pendingUntilDate === 0
        ? null
        : `Pendentes e previstos até a data (${formatAmountText(preview.pendingUntilDate, { showSign: true })}) não entram nesta conta.`,
  }
}

const STATUS_LABEL: Record<ReconciliationStatus, string> = {
  MATCHED: 'Sem diferença',
  ADJUSTED: 'Com ajuste',
  UNDONE: 'Desfeita',
}

/** Suspeito como a rota `suspects` devolve (datas em ISO). */
export interface SuspectDto {
  kind: string
  reason: string
  items: Array<{ id: string; date: string; amount: number; description: string }>
}

export function describeSuspect(txn: { date: string; description: string }): string {
  const [, month, day] = txn.date.slice(0, 10).split('-')
  return `${day}/${month} · ${txn.description}`
}

/** Linha do histórico: data, resultado, antes, informado e diferença. */
export function describeHistory(row: {
  asOfDate: string
  status: ReconciliationStatus
  ledgerBalance: number
  bankBalance: number
  difference: number
}): { title: string; detail: string } {
  const [year, month, day] = row.asOfDate.split('-')
  return {
    title: `${day}/${month}/${year} · ${STATUS_LABEL[row.status]}`,
    detail: `Antes ${formatAmountText(row.ledgerBalance)} · Informado ${formatAmountText(row.bankBalance)} · Diferença ${formatAmountText(row.difference, { showSign: true })}`,
  }
}
