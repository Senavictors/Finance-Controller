/**
 * Datas de calendário como `YYYY-MM-DD` (ADR-002). Toda a aritmética é feita em UTC, então o
 * resultado não depende do `TZ` do processo. Nenhuma função lê o relógio: o instante é sempre
 * parâmetro.
 */
import { RecurringError } from './errors'

export const BUSINESS_TIME_ZONE = 'America/Sao_Paulo'

const DAY_MS = 86_400_000

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T12:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && toIsoDate(date) === value
}

export function assertIsoDate(value: string, field = 'data'): void {
  if (!isIsoDate(value)) {
    throw new RecurringError('RECURRING_INVALID_INPUT', `Data inválida em ${field}.`, { field })
  }
}

/** `YYYY-MM-DD` -> `Date` ao meio-dia UTC. */
export function fromIsoDate(value: string): Date {
  assertIsoDate(value)
  return new Date(`${value}T12:00:00.000Z`)
}

export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function addDays(iso: string, days: number): string {
  return toIsoDate(new Date(fromIsoDate(iso).getTime() + days * DAY_MS))
}

/** `b - a` em dias de calendário. */
export function diffDays(a: string, b: string): number {
  return Math.round((fromIsoDate(b).getTime() - fromIsoDate(a).getTime()) / DAY_MS)
}

export function maxIso(a: string, b: string): string {
  return a >= b ? a : b
}

export function minIso(a: string, b: string): string {
  return a <= b ? a : b
}

/** Dia de calendário em que o instante `now` cai no fuso de negócio. */
export function todayInZone(now: Date, timeZone: string = BUSINESS_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}
