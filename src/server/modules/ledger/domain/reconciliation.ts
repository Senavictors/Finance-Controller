/**
 * Regras puras da conferência de saldo (FC2-F1-04, ADR-019). Sem banco e sem relógio
 * implícito: o instante atual chega como argumento. Centavos inteiros assinados; datas de
 * calendário ao meio-dia UTC.
 */
import { assertCalendarDate } from './rules'
import {
  LedgerError,
  MAX_ABS_AMOUNT,
  type AccountKind,
  type Buckets,
  type TxnStatus,
} from './types'

export const RECONCILIATION_ADJUSTMENT_DESCRIPTION = 'Ajuste de conciliação'

/** Fuso de negócio (ADR-002): "hoje" é o dia de calendário de São Paulo. */
const BUSINESS_TIME_ZONE = 'America/Sao_Paulo'

/**
 * Cartão: a dívida informada inclui a fatura aberta, cujas compras ainda são `PENDING` (e um
 * `PLANNED` até a data é compra não promovida). Parcelas futuras ficam fora pela data de corte.
 * Nas demais contas só o compensado é comparável com o banco.
 */
export function countsInComparison(accountType: AccountKind, status: TxnStatus): boolean {
  return accountType === 'CREDIT_CARD' || status === 'CLEARED' || status === 'RECONCILED'
}

/** Saldo comparável com o informado, a partir das somas por balde até a data. */
export function comparableBalance(accountType: AccountKind, sums: Buckets): number {
  return accountType === 'CREDIT_CARD' ? sums.cleared + sums.pending + sums.planned : sums.cleared
}

/** Pendentes e previstos que ficam FORA da comparação (no cartão, nada fica de fora). */
export function excludedFromComparison(accountType: AccountKind, sums: Buckets): number {
  return accountType === 'CREDIT_CARD' ? 0 : sums.pending + sums.planned
}

/** Diferença entre o saldo do banco e o do ledger: o valor que o ajuste precisa somar. */
export function computeDifference(bankBalance: number, ledgerBalance: number): number {
  return bankBalance - ledgerBalance + 0 // `+ 0` converte -0 em 0
}

/** `AAAA-MM-DD` de uma data de calendário (meio-dia UTC). */
export function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/** Chave de idempotência do ajuste: uma conferência por conta e data. */
export function reconciliationKey(accountId: string, asOfDate: Date): string {
  return `reconciliation:${accountId}:${dateKey(asOfDate)}`
}

/** Dia de hoje no fuso de negócio, como `AAAA-MM-DD`. */
export function businessToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIME_ZONE }).format(now)
}

/** Saldo informado: inteiro (centavos) dentro da faixa da coluna; zero e negativo valem. */
export function assertBankBalance(value: number): void {
  if (!Number.isInteger(value)) {
    throw new LedgerError('LEDGER_INVALID_INPUT', 'Informe o saldo em centavos inteiros.', {
      field: 'bankBalance',
    })
  }
  if (Math.abs(value) > MAX_ABS_AMOUNT) {
    throw new LedgerError('LEDGER_AMOUNT_OUT_OF_RANGE', 'Saldo acima do limite.', {
      field: 'bankBalance',
    })
  }
}

/** A data não pode ser posterior a hoje (São Paulo). */
export function assertNotFuture(asOfDate: Date, now: Date): void {
  assertCalendarDate(asOfDate, 'asOfDate')
  if (dateKey(asOfDate) > businessToday(now)) {
    throw new LedgerError('RECON_DATE_IN_FUTURE', 'A data da conferência não pode ser futura.')
  }
}

/**
 * A data não pode ser anterior à última conferência ativa da conta. Igual é permitido: repetir
 * a mesma conta e data atualiza a conferência existente.
 */
export function assertNotBeforeLast(asOfDate: Date, lastDate: Date | null): void {
  if (lastDate && dateKey(asOfDate) < dateKey(lastDate)) {
    const [year, month, day] = dateKey(lastDate).split('-')
    throw new LedgerError(
      'RECON_DATE_BEFORE_LAST',
      `Já há uma conferência em ${day}/${month}/${year}. Use essa data ou uma posterior.`,
      { lastDate: dateKey(lastDate) },
    )
  }
}
