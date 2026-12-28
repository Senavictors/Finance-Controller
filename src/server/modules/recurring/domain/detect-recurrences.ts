/**
 * Detecção de gastos que se repetem (FC2-EX-24). Puro e determinístico: `today` é parâmetro.
 *
 * - Entra só gasto (`EXPENSE`) efetivado; IOF, juros, multa, tarifa, estorno, ajuste,
 *   transferência, pagamento de fatura, aporte em meta e gasto devolvido por inteiro ficam fora.
 * - Grupo = conta + favorecido normalizado + faixa de valor (até 15% acima do menor).
 * - Mensal: 3 ocorrências em 4 meses seguidos, com o dia até 3 do habitual (virada de mês
 *   inclusive). A janela termina no último mês com dados da conta ou no anterior.
 * - Anual: 2 ou mais cobranças seguidas separadas por um ano (até 3 dias), a última há menos de
 *   um ano.
 * - Grupo com mediana acima de 1 cobrança por mês é descartado.
 */
import { createHash } from 'node:crypto'

import { inferNonSpendingKind } from '@/server/modules/imports/domain/file/classify'
import { cleanBankDescription } from '@/server/modules/merchants/domain/clean-bank-description'
import {
  merchantDisplayName,
  normalizeMerchantKey,
} from '@/server/modules/merchants/domain/normalize-merchant'
import { classifyCharge } from '@/server/modules/reports/domain/charge-description'
import { merchantName } from '@/server/modules/reports/domain/merchant'

import { addDays, diffDays, minIso } from './dates'
import { addMonthsToMonth, competence, dayInMonth, median, monthOf } from './recurrence-calendar'
import type { RecurrenceTxn } from './recurrence-data'

export const SUGGESTION_AMOUNT_TOLERANCE_PCT = 15
export const SUGGESTION_DAY_TOLERANCE = 3
export const SUGGESTION_WINDOW_MONTHS = 4
export const SUGGESTION_MIN_MONTHS = 3
const ANNUAL_MAX_AGE_DAYS = 366 + SUGGESTION_DAY_TOLERANCE

export type Periodicity = 'mensal' | 'anual'

export interface SuggestionOccurrence {
  id: string
  data: string
  /** Módulo. */
  valorCents: number
}

export interface RecurrenceSuggestion {
  /** Chave estável (hash): conta + favorecido + faixa de valor. */
  chave: string
  /** Chaves gravadas na dispensa (a principal primeiro). */
  chaves: string[]
  nome: string
  contaId: string
  estabelecimentoId: string | null
  /** Mediana das ocorrências usadas, módulo. */
  valorTipicoCents: number
  diaTipico: number
  periodicidade: Periodicity
  /** 1 a 12, só nas anuais. */
  mesAnual: number | null
  ocorrencias: SuggestionOccurrence[]
  categoriaId: string | null
  /** Vínculos das cobranças usadas com cadastros existentes. */
  vinculos: { seriesIds: string[]; emprestimo: boolean; parcelaDeCartao: boolean }
}

const originalText = (txn: RecurrenceTxn) => txn.rawDescription?.trim() || txn.description

/** Favorecido normalizado: nome sozinho e "Pagamento de boleto efetuado - nome" são o mesmo. */
export function payeeKey(description: string): string {
  return normalizeMerchantKey(cleanBankDescription(merchantName(description)).cleaned)
}

/** Cobrança que não é conta nem assinatura, pelo texto. */
export function isNoiseDescription(description: string): boolean {
  const plain = description.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  return (
    classifyCharge(description) !== null ||
    /\b(estornos?|ajustes?|iof)\b/.test(plain) ||
    inferNonSpendingKind(description, false) !== undefined
  )
}

function isCandidate(txn: RecurrenceTxn): boolean {
  return (
    txn.status !== 'PLANNED' &&
    txn.kind === 'EXPENSE' &&
    txn.amountCents < 0 &&
    txn.refundedCents < Math.abs(txn.amountCents) &&
    !txn.goalContribution &&
    !txn.tags.some((tag) => tag === 'estorno' || tag.startsWith('meta:')) &&
    !isNoiseDescription(originalText(txn)) &&
    !isNoiseDescription(txn.description)
  )
}

const valueBucket = (cents: number) =>
  Math.floor(Math.log(cents) / Math.log(1 + SUGGESTION_AMOUNT_TOLERANCE_PCT / 100))

export function suggestionKey(accountId: string, payee: string, cents: number): string {
  return createHash('sha256')
    .update(`${accountId}\u0000${payee}\u0000${valueBucket(cents)}`)
    .digest('hex')
    .slice(0, 32)
}

/** Faixas de valor: cada uma vai do menor valor até 15% acima dele. */
function valueBands(rows: readonly RecurrenceTxn[]): RecurrenceTxn[][] {
  const sorted = [...rows].sort(
    (a, b) => Math.abs(a.amountCents) - Math.abs(b.amountCents) || a.id.localeCompare(b.id),
  )
  const bands: RecurrenceTxn[][] = []
  let anchor = 0
  for (const row of sorted) {
    const value = Math.abs(row.amountCents)
    if (bands.length === 0 || value * 100 > anchor * (100 + SUGGESTION_AMOUNT_TOLERANCE_PCT)) {
      anchor = value
      bands.push([])
    }
    bands.at(-1)!.push(row)
  }
  return bands.map((band) =>
    band.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
  )
}

interface Pattern {
  periodicidade: Periodicity
  dia: number
  used: RecurrenceTxn[]
}

function monthlyPattern(rows: readonly RecurrenceTxn[], lastData: string): Pattern | null {
  const lastMonth = monthOf(lastData)
  let best: { hits: number; distance: number; day: number; used: RecurrenceTxn[] } | null = null
  let bestOffsets: number[] = []
  let bestCounts: number[] = []
  const days = [...new Set(rows.map((row) => Number(row.date.slice(8, 10))))].sort((a, b) => b - a)

  for (const end of [lastMonth, addMonthsToMonth(lastMonth, -1)]) {
    const months = new Set(
      Array.from({ length: SUGGESTION_WINDOW_MONTHS }, (_, i) => addMonthsToMonth(end, -i)),
    )
    for (const day of days) {
      const byMonth = new Map<string, Array<{ row: RecurrenceTxn; offset: number }>>()
      for (const row of rows) {
        const { month, offset } = competence(row.date, day)
        if (!months.has(month)) continue
        byMonth.set(month, [...(byMonth.get(month) ?? []), { row, offset }])
      }
      const picked = [...byMonth.keys()].sort().flatMap((month) => {
        const closest = byMonth
          .get(month)!
          .filter((item) => Math.abs(item.offset) <= SUGGESTION_DAY_TOLERANCE)
          .sort((a, b) => Math.abs(a.offset) - Math.abs(b.offset))[0]
        return closest ? [closest] : []
      })
      const hits = picked.length
      const distance = picked.reduce((sum, item) => sum + Math.abs(item.offset), 0)
      if (
        hits >= SUGGESTION_MIN_MONTHS &&
        (!best || hits > best.hits || (hits === best.hits && distance < best.distance))
      ) {
        best = { hits, distance, day, used: picked.map((item) => item.row) }
        bestOffsets = picked.map((item) => item.offset)
        bestCounts = [...byMonth.values()].map((items) => items.length)
      }
    }
  }

  if (!best) return null
  // Mediana de cobranças por mês acima de 1: corrida, mercado e afins.
  const counts = [...bestCounts].sort((a, b) => a - b)
  const middle = (counts[Math.floor((counts.length - 1) / 2)]! + counts[counts.length >> 1]!) / 2
  if (middle > 1) return null
  const shifted = best.day + median(bestOffsets)
  const dia = shifted > 31 ? shifted - 31 : shifted < 1 ? shifted + 31 : shifted
  return { periodicidade: 'mensal', dia, used: best.used }
}

function oneYearApart(earlier: string, later: string): boolean {
  const anniversary = dayInMonth(
    addMonthsToMonth(monthOf(earlier), 12),
    Number(earlier.slice(8, 10)),
  )
  return Math.abs(diffDays(anniversary, later)) <= SUGGESTION_DAY_TOLERANCE
}

function annualPattern(rows: readonly RecurrenceTxn[], lastData: string): Pattern | null {
  const used = [rows.at(-1)!]
  for (let index = rows.length - 2; index >= 0; index -= 1) {
    if (!oneYearApart(rows[index]!.date, used[0]!.date)) break
    used.unshift(rows[index]!)
  }
  if (used.length < 2 || used.at(-1)!.date < addDays(lastData, -ANNUAL_MAX_AGE_DAYS)) return null
  return { periodicidade: 'anual', dia: Number(used.at(-1)!.date.slice(8, 10)), used }
}

function mostFrequentCategory(used: readonly RecurrenceTxn[]): string | null {
  const counts = new Map<string, number>()
  // Do mais recente para o mais antigo: no empate vence a categoria mais nova.
  for (const row of [...used].reverse()) {
    if (row.categoryId) counts.set(row.categoryId, (counts.get(row.categoryId) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

export function detectRecurrences(
  txns: readonly RecurrenceTxn[],
  opts: { today: string },
): RecurrenceSuggestion[] {
  // Até onde os dados de cada conta chegam: mês sem importação não conta como falha.
  const lastData = new Map<string, string>()
  for (const txn of txns) {
    if (txn.status === 'PLANNED') continue
    const date = minIso(txn.date, opts.today)
    if (date > (lastData.get(txn.accountId) ?? '')) lastData.set(txn.accountId, date)
  }

  const groups = new Map<string, { payee: string; rows: RecurrenceTxn[] }>()
  for (const txn of txns) {
    if (!isCandidate(txn) || txn.date > opts.today) continue
    const payee = payeeKey(originalText(txn))
    if (payee === '') continue
    const id = `${txn.accountId}\u0000${payee}`
    const group = groups.get(id) ?? { payee, rows: [] }
    group.rows.push(txn)
    groups.set(id, group)
  }

  const taken = new Set<string>()
  const suggestions: RecurrenceSuggestion[] = []
  for (const [, group] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    for (const rows of valueBands(group.rows)) {
      const accountId = rows[0]!.accountId
      const last = lastData.get(accountId)!
      const pattern = monthlyPattern(rows, last) ?? annualPattern(rows, last)
      if (!pattern) continue

      const value = (row: RecurrenceTxn) => Math.abs(row.amountCents)
      const typical = median(pattern.used.map(value))
      const latest = pattern.used.at(-1)!
      const keys = [value(rows[0]!), typical, value(latest)].map((cents) =>
        suggestionKey(accountId, group.payee, cents),
      )
      let chave = keys[0]!
      for (let n = 2; taken.has(chave); n += 1) chave = `${keys[0]}-${n}`
      taken.add(chave)

      suggestions.push({
        chave,
        chaves: [...new Set([chave, ...(chave === keys[0] ? keys : keys.slice(1))])],
        nome: merchantDisplayName(merchantName(originalText(latest))) || latest.description,
        contaId: accountId,
        estabelecimentoId:
          [...pattern.used].reverse().find((row) => row.merchantId)?.merchantId ?? null,
        valorTipicoCents: typical,
        diaTipico: pattern.dia,
        periodicidade: pattern.periodicidade,
        mesAnual: pattern.periodicidade === 'anual' ? Number(latest.date.slice(5, 7)) : null,
        ocorrencias: pattern.used.map((row) => ({
          id: row.id,
          data: row.date,
          valorCents: value(row),
        })),
        categoriaId: mostFrequentCategory(pattern.used),
        vinculos: {
          seriesIds: [...new Set(pattern.used.flatMap((row) => row.seriesId ?? []))],
          emprestimo: pattern.used.some((row) => row.loanInstallment),
          parcelaDeCartao: pattern.used.some((row) => (row.installment?.count ?? 1) > 1),
        },
      })
    }
  }
  return suggestions.sort(
    (a, b) => b.valorTipicoCents - a.valorTipicoCents || a.chave.localeCompare(b.chave),
  )
}

/** Dispensada por qualquer uma das chaves de faixa do grupo. */
export function isDismissed(
  suggestion: Pick<RecurrenceSuggestion, 'chaves'>,
  dismissed: ReadonlySet<string>,
): boolean {
  return suggestion.chaves.some((key) => dismissed.has(key))
}
