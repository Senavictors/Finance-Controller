/** Formulário de recorrência (puro): monta o RRULE e o corpo de `POST /api/recurring`. */
import {
  buildMonthlyRRule,
  clampShortMonths,
  parseRRule,
} from '@/server/modules/recurring/domain/rrule'
import type { SeriesView } from '@/server/modules/recurring'

/** `CUSTOM`: regra que o formulário não sabe representar; fica como está. */
export type RecurringFrequency = 'MONTHLY_DAY' | 'MONTHLY_LAST' | 'WEEKLY' | 'YEARLY' | 'CUSTOM'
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
  /** RRULE gravada, usada só com `CUSTOM`. */
  customRule?: string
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
  form: Pick<RecurringFormState, 'frequency' | 'dayOfMonth' | 'weekdays' | 'customRule'>,
): string | null {
  switch (form.frequency) {
    case 'CUSTOM':
      return form.customRule ?? null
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

type FrequencyFields = Pick<
  RecurringFormState,
  'frequency' | 'dayOfMonth' | 'weekdays' | 'customRule'
>

/** Lê a RRULE gravada; o que o formulário não representa sem perda vira `CUSTOM`. */
function readRule(rrule: string, dtstart: string): FrequencyFields {
  const day = String(Number(dtstart.slice(8, 10)))
  const base = { dayOfMonth: day, weekdays: [] as string[] }
  const custom: FrequencyFields = { ...base, frequency: 'CUSTOM', customRule: rrule }
  try {
    const rule = parseRRule(rrule)
    if (rule.interval !== 1 || rule.count !== null || rule.until !== null) return custom
    if (rrule === buildMonthlyRRule('LAST')) return { ...base, frequency: 'MONTHLY_LAST' }
    if (rule.freq === 'MONTHLY') {
      const last = rule.byMonthDay.length ? Math.max(...rule.byMonthDay) : Number(day)
      const plain = rrule === 'FREQ=MONTHLY' || (last > 0 && rrule === buildMonthlyRRule(last))
      return plain ? { ...base, frequency: 'MONTHLY_DAY', dayOfMonth: String(last) } : custom
    }
    if (rule.freq === 'WEEKLY' && rule.byDay.length > 0 && rule.byMonth.length === 0) {
      // `byDay` usa 0 = domingo; os códigos do formulário começam na segunda.
      const weekdays = rule.byDay.map((index) => WEEKDAY_OPTIONS[(index + 6) % 7].code)
      return { ...base, frequency: 'WEEKLY', weekdays }
    }
    if (rrule === 'FREQ=YEARLY' || rrule === clampShortMonths('FREQ=YEARLY', dtstart)) {
      return { ...base, frequency: 'YEARLY' }
    }
    return custom
  } catch {
    return custom
  }
}

export function formFromSeries(series: SeriesView): RecurringFormState {
  return {
    name: series.name,
    amountCents: Math.abs(series.amount),
    accountId: series.accountId,
    toAccountId: series.toAccountId ?? '',
    categoryId: series.categoryId ?? '',
    // Parcela de empréstimo não é criável aqui; o tipo não muda na edição.
    kind: series.kind === 'LOAN_INSTALLMENT' ? 'BILL' : series.kind,
    dtstart: series.dtstart,
    autoConfirm: series.autoConfirm,
    ...readRule(series.rrule, series.dtstart),
  }
}

export type SeriesPatchResult =
  | { ok: true; patch: Record<string, unknown>; previous: Record<string, unknown> }
  | { ok: false; errors: Partial<Record<string, string>> }

/**
 * Corpo de `PATCH /api/recurring/[id]` só com o que mudou (enviar o resto refaria os previstos),
 * e os valores anteriores para o Desfazer.
 */
export function buildSeriesPatch(series: SeriesView, form: RecurringFormState): SeriesPatchResult {
  const result = buildRecurringBody(form)
  if (!result.ok) return result
  const initial = formFromSeries(series)
  const patch: Record<string, unknown> = {}
  const previous: Record<string, unknown> = {}
  const change = (key: string, value: unknown, before: unknown) => {
    patch[key] = value
    previous[key] = before
  }

  if (form.name.trim() !== series.name) change('name', form.name.trim(), series.name)
  if (form.amountCents !== initial.amountCents) {
    change('amount', form.amountCents, initial.amountCents)
  }
  if (form.accountId !== series.accountId) change('accountId', form.accountId, series.accountId)
  if (series.kind === 'TRANSFER') {
    if (form.toAccountId !== initial.toAccountId) {
      change('toAccountId', form.toAccountId, series.toAccountId)
    }
  } else if (form.categoryId !== initial.categoryId) {
    change('categoryId', form.categoryId || null, series.categoryId)
  }
  const moved = form.dtstart !== series.dtstart
  if (moved) change('dtstart', form.dtstart, series.dtstart)
  const rrule = buildRecurringRRule(form)
  // Mudou a data: a regra vai junto, porque dia e mês implícitos saem dela.
  if (rrule !== buildRecurringRRule(initial) || (moved && form.frequency !== 'CUSTOM')) {
    change('rrule', rrule, series.rrule)
  }
  if (form.autoConfirm !== series.autoConfirm) {
    change('autoConfirm', form.autoConfirm, series.autoConfirm)
  }
  return { ok: true, patch, previous }
}
