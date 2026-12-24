import { BudgetError } from './errors'

/**
 * Ciclo de orçamento (ADR-021): mês calendário ou ciclo de renda (do pagamento até a véspera do
 * próximo). Puro: a data de referência é parâmetro e todas as datas são `YYYY-MM-DD`; a
 * aritmética usa só UTC, então o resultado não depende do `TZ` do processo. Usado pelo Flex
 * (FC2-F3-03) e pela engine Disponível (FC2-F3-02).
 */

export const BUDGET_TIME_ZONE = 'America/Sao_Paulo'

export type CycleMode = 'CALENDAR_MONTH' | 'INCOME_CYCLE'

export interface CycleConfig {
  mode: CycleMode
  /** Dia do pagamento (1 a 31). Obrigatório em `INCOME_CYCLE`; ignorado no mês calendário. */
  payDay?: number | null
}

export interface CycleWindow {
  /** Primeiro dia do ciclo (`YYYY-MM-DD`). */
  start: string
  /** Último dia do ciclo, inclusive. */
  end: string
}

export interface ResolvedCycle extends CycleWindow {
  /** Posição de hoje no ciclo, a partir de 1. */
  dayIndex: number
  daysInCycle: number
  /** De hoje até `end`, inclusive; mínimo 1. */
  daysRemaining: number
}

const DAY_MS = 86_400_000
const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function utcMs(year: number, monthIndex: number, day: number): number {
  return Date.UTC(year, monthIndex, day, 12)
}

function isoOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** `YYYY-MM-DD` estrito e existente -> meio-dia UTC em milissegundos. */
function parseIso(value: string): number {
  const ms = ISO_PATTERN.test(value) ? Date.parse(`${value}T12:00:00.000Z`) : Number.NaN
  if (Number.isNaN(ms) || isoOf(ms) !== value) {
    throw new BudgetError('BUDGET_INVALID_INPUT', `Data inválida: ${value}.`, { value })
  }
  return ms
}

/** Dias de `from` até `to` (0 no mesmo dia). */
export function daysBetween(from: string, to: string): number {
  return Math.round((parseIso(to) - parseIso(from)) / DAY_MS)
}

/** Dia de calendário (`YYYY-MM-DD`) em que o instante `now` cai no fuso `timeZone`. */
export function calendarDayInZone(now: Date, timeZone: string = BUDGET_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

/** Data de pagamento no mês (índice pode estourar o ano); mês curto cai no último dia. */
function payDateMs(year: number, monthIndex: number, payDay: number): number {
  const lastDay = new Date(utcMs(year, monthIndex + 1, 0)).getUTCDate()
  return utcMs(year, monthIndex, Math.min(payDay, lastDay))
}

function windowFor(todayMs: number, config: CycleConfig): { startMs: number; endMs: number } {
  const date = new Date(todayMs)
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth()

  if (config.mode === 'CALENDAR_MONTH') {
    return { startMs: utcMs(year, month, 1), endMs: utcMs(year, month + 1, 0) }
  }

  const { payDay } = config
  if (typeof payDay !== 'number' || !Number.isInteger(payDay) || payDay < 1 || payDay > 31) {
    throw new BudgetError(
      'BUDGET_INVALID_INPUT',
      'O ciclo de renda exige o dia do pagamento (1 a 31).',
      { field: 'payDay' },
    )
  }
  const startMonth = todayMs >= payDateMs(year, month, payDay) ? month : month - 1
  return {
    startMs: payDateMs(year, startMonth, payDay),
    endMs: payDateMs(year, startMonth + 1, payDay) - DAY_MS,
  }
}

/** Posição de `today` dentro de uma janela já conhecida (limitada às bordas do ciclo). */
export function cyclePosition(today: string, cycle: CycleWindow): ResolvedCycle {
  const daysInCycle = daysBetween(cycle.start, cycle.end) + 1
  if (daysInCycle < 1) {
    throw new BudgetError('BUDGET_INVALID_INPUT', 'O fim do ciclo é anterior ao início.')
  }
  const dayIndex = Math.min(daysInCycle, Math.max(1, daysBetween(cycle.start, today) + 1))
  return {
    start: cycle.start,
    end: cycle.end,
    dayIndex,
    daysInCycle,
    daysRemaining: Math.max(1, daysBetween(today, cycle.end) + 1),
  }
}

/**
 * Ciclo que contém `today`. Sem ajuste de dia útil: o ciclo começa no dia nominal do pagamento
 * (ver `docs/domain/flex.md`).
 */
export function resolveCycle(today: string, config: CycleConfig): ResolvedCycle {
  const { startMs, endMs } = windowFor(parseIso(today), config)
  return cyclePosition(today, { start: isoOf(startMs), end: isoOf(endMs) })
}
