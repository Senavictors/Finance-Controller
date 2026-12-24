/** Regras puras de uma série: tipo do lançamento, sinal do valor e validação dos campos. */
import { assertIsoDate } from './dates'
import { RecurringError } from './errors'
import { parseRRule } from './rrule'

export const SERIES_KINDS = [
  'BILL',
  'SUBSCRIPTION',
  'INCOME',
  'TRANSFER',
  'LOAN_INSTALLMENT',
  'TAX',
] as const
export type SeriesKind = (typeof SERIES_KINDS)[number]

export const MAX_DAY_TOLERANCE = 30

/** `amount` assinado a partir do módulo: só `INCOME` entra; o resto sai da conta de origem. */
export function signedSeriesAmount(kind: SeriesKind, magnitude: number): number {
  if (!Number.isInteger(magnitude) || magnitude <= 0 || magnitude > 2_000_000_000) {
    throw new RecurringError(
      'RECURRING_INVALID_INPUT',
      'O valor deve ser um inteiro positivo, em centavos.',
      { field: 'amount' },
    )
  }
  return kind === 'INCOME' ? magnitude : -magnitude
}

function invalid(field: string, message: string): never {
  throw new RecurringError('RECURRING_INVALID_INPUT', message, { field })
}

export function validateSeries(series: {
  kind: SeriesKind
  name: string
  accountId: string
  toAccountId: string | null
  amountTolerancePct: number
  dayTolerance: number
  rrule: string
  dtstart: string
  until: string | null
}): void {
  if (!SERIES_KINDS.includes(series.kind)) invalid('kind', 'Tipo de série inválido.')
  if (series.name.trim() === '' || series.name.length > 255) invalid('name', 'Nome inválido.')
  if (series.kind === 'TRANSFER') {
    if (!series.toAccountId) invalid('toAccountId', 'Transferência exige a conta de destino.')
    if (series.toAccountId === series.accountId) {
      invalid('toAccountId', 'Origem e destino devem ser contas diferentes.')
    }
  } else if (series.toAccountId) {
    invalid('toAccountId', 'Conta de destino só se aplica a transferências.')
  }
  const { amountTolerancePct: pct, dayTolerance: days } = series
  if (!Number.isInteger(pct) || pct < 0 || pct > 100) {
    invalid('amountTolerancePct', 'Tolerância de valor deve estar entre 0 e 100.')
  }
  if (!Number.isInteger(days) || days < 0 || days > MAX_DAY_TOLERANCE) {
    invalid('dayTolerance', `Tolerância de dias deve estar entre 0 e ${MAX_DAY_TOLERANCE}.`)
  }
  assertIsoDate(series.dtstart, 'dtstart')
  if (series.until !== null) {
    assertIsoDate(series.until, 'until')
    if (series.until < series.dtstart) invalid('until', 'until é anterior a dtstart.')
  }
  parseRRule(series.rrule)
}
