/** Formulário de recorrência (puro): monta o RRULE e o corpo de `POST /api/recurring`. */
import { buildMonthlyRRule } from '@/server/modules/recurring/domain/rrule'

export type RecurringFrequency = 'MONTHLY_DAY' | 'MONTHLY_LAST' | 'WEEKLY' | 'YEARLY'
export type RecurringKind = 'BILL' | 'SUBSCRIPTION' | 'INCOME' | 'TRANSFER' | 'TAX'

export interface RecurringFormState {
  name: string
  amountCents: number
  accountId: string
  toAccountId: string
  categoryId: string
  kind: RecurringKind
  frequency: RecurringFrequency
  /** Texto digitado (frequência mensal no dia N). */
  dayOfMonth: string
  /** Códigos da RRULE (`MO`, `TU`...), frequência semanal. */
  weekdays: string[]
  dtstart: string
  autoConfirm: boolean
}

export const WEEKDAY_OPTIONS = [
  { code: 'MO', label: 'Seg' },
  { code: 'TU', label: 'Ter' },
  { code: 'WE', label: 'Qua' },
  { code: 'TH', label: 'Qui' },
  { code: 'FR', label: 'Sex' },
  { code: 'SA', label: 'Sáb' },
  { code: 'SU', label: 'Dom' },
] as const

export const emptyRecurringForm = (today: string, accountId: string): RecurringFormState => ({
  name: '',
  amountCents: 0,
  accountId,
  toAccountId: '',
  categoryId: '',
  kind: 'BILL',
  frequency: 'MONTHLY_DAY',
  dayOfMonth: String(Number(today.slice(8, 10))),
  weekdays: [],
  dtstart: today,
  autoConfirm: false,
})

function parseDay(text: string): number | null {
  const day = Number(text.trim())
  return Number.isInteger(day) && day >= 1 && day <= 31 ? day : null
}

/** `null` quando falta o dia (mensal ou semanal). */
export function buildRecurringRRule(
  form: Pick<RecurringFormState, 'frequency' | 'dayOfMonth' | 'weekdays'>,
): string | null {
  switch (form.frequency) {
    case 'MONTHLY_LAST':
      return buildMonthlyRRule('LAST')
    case 'MONTHLY_DAY': {
      const day = parseDay(form.dayOfMonth)
      return day === null ? null : buildMonthlyRRule(day)
    }
    case 'WEEKLY': {
      const days = WEEKDAY_OPTIONS.filter(({ code }) => form.weekdays.includes(code))
      return days.length ? `FREQ=WEEKLY;BYDAY=${days.map((d) => d.code).join(',')}` : null
    }
    case 'YEARLY':
      // O dia e o mês saem da data inicial; o servidor ajusta 29/30/31.
      return 'FREQ=YEARLY'
  }
}

export function shortMonthHint(
  form: Pick<RecurringFormState, 'frequency' | 'dayOfMonth' | 'dtstart'>,
): string | null {
  const day =
    form.frequency === 'MONTHLY_DAY'
      ? parseDay(form.dayOfMonth)
      : form.frequency === 'YEARLY'
        ? Number(form.dtstart.slice(8, 10))
        : null
  return day !== null && day >= 29 ? 'Em meses curtos cai no último dia.' : null
}

export type RecurringBodyResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; errors: Partial<Record<string, string>> }

export function buildRecurringBody(form: RecurringFormState): RecurringBodyResult {
  const errors: Partial<Record<string, string>> = {}
  const rrule = buildRecurringRRule(form)
  if (!form.name.trim()) errors.name = 'Informe o nome.'
  if (form.amountCents <= 0) errors.amount = 'Informe o valor.'
  if (!form.accountId) errors.accountId = 'Escolha a conta.'
  if (form.kind === 'TRANSFER' && !form.toAccountId) errors.toAccountId = 'Escolha o destino.'
  if (!form.dtstart) errors.dtstart = 'Informe a data inicial.'
  if (rrule === null) {
    errors.rrule =
      form.frequency === 'WEEKLY' ? 'Escolha ao menos um dia.' : 'Informe um dia de 1 a 31.'
  }
  if (rrule === null || Object.keys(errors).length > 0) return { ok: false, errors }

  return {
    ok: true,
    body: {
      kind: form.kind,
      name: form.name.trim(),
      amount: form.amountCents,
      accountId: form.accountId,
      ...(form.kind === 'TRANSFER' ? { toAccountId: form.toAccountId } : {}),
      ...(form.kind !== 'TRANSFER' && form.categoryId ? { categoryId: form.categoryId } : {}),
      rrule,
      dtstart: form.dtstart,
      autoConfirm: form.autoConfirm,
    },
  }
}
