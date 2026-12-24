/**
 * Limites do ciclo atual (FC2-F2-03), usados para saber se uma fatura pesa no caixa deste ciclo.
 * Puro, em dias de calendário `AAAA-MM-DD`.
 */

export type CycleSettings = { mode: 'CALENDAR_MONTH' } | { mode: 'INCOME_CYCLE'; payDay: number }

export interface CycleBounds {
  start: string
  end: string
}

const DAY_MS = 86_400_000

const iso = (time: number) => new Date(time).toISOString().slice(0, 10)

/** Dia `day` do mês (índice 0-11, aceita transbordo), limitado ao último dia do mês. */
function dayOfMonth(year: number, month: number, day: number): number {
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return Date.UTC(year, month, Math.min(day, lastDay))
}

/**
 * `CALENDAR_MONTH`: primeiro ao último dia do mês de `today`. `INCOME_CYCLE`: do último dia de
 * pagamento (inclusive) até a véspera do próximo; em mês curto o pagamento cai no último dia.
 */
export function getCycleBounds(today: string, settings: CycleSettings): CycleBounds {
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7)) - 1
  const now = Date.UTC(year, month, Number(today.slice(8, 10)))

  if (settings.mode === 'CALENDAR_MONTH') {
    return { start: iso(Date.UTC(year, month, 1)), end: iso(dayOfMonth(year, month, 31)) }
  }

  const { payDay } = settings
  if (!Number.isInteger(payDay) || payDay < 1 || payDay > 31) {
    throw new RangeError('payDay deve ser um inteiro de 1 a 31.')
  }
  const startMonth = now >= dayOfMonth(year, month, payDay) ? month : month - 1
  return {
    start: iso(dayOfMonth(year, startMonth, payDay)),
    end: iso(dayOfMonth(year, startMonth + 1, payDay) - DAY_MS),
  }
}
