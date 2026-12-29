/**
 * Detecção de gastos que se repetem (FC2-EX-24). Puro e determinístico: `today` é parâmetro.
 *
 * - Entra só gasto (`EXPENSE`) efetivado; IOF, juros, multa, tarifa, estorno, ajuste,
 *   transferência, pagamento de fatura, aporte em meta e gasto devolvido por inteiro ficam fora.
 * - Grupo = conta + favorecido (`merchantId`; sem ele, o nome normalizado) + faixa de valor (até
 *   15% acima do menor).
 * - Mensal: 3 ocorrências em 4 meses seguidos, com o dia até 3 do habitual (virada de mês
 *   inclusive). A janela termina no último mês com dados da conta ou no anterior.
 * - Anual: 2 ou mais cobranças seguidas separadas por um ano (até 3 dias), a última há menos de
 *   um ano.
 * - Faixa com mediana acima de 1 cobrança por mês é descartada.
 * - Favorecido frequente (mediana acima de 2 por mês, todas as faixas juntas): só vale faixa de
 *   preço fixo (usadas iguais dentro de 1%); com mais de 4 faixas assim, nenhuma (consumo).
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
/** Acima disso o favorecido é frequente (mercado, corridas, loja de aplicativos). */
const MAX_PAYEE_CHARGES_PER_MONTH = 2
const FIXED_PRICE_TOLERANCE_PCT = 1
/** Mais faixas fixas que isto num favorecido frequente é padrão de consumo. */
const MAX_FIXED_BANDS_PER_FREQUENT_PAYEE = 4
const ANNUAL_MAX_AGE_DAYS = 366 + SUGGESTION_DAY_TOLERANCE

export type Periodicity = 'mensal' | 'anual'

export interface SuggestionOccurrence {
  id: string
  data: string
  /** Módulo. */
  valorCents: number
}

export interface RecurrenceSuggestion {
  /** Hash de conta + favorecido + faixa do menor valor: única por sugestão. */
  chave: string
  /** A `chave` e as impressões (hash) dos valores da faixa; é o que a dispensa grava. */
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

const hash = (...parts: Array<string | number>) =>
  createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 32)

/**
 * Chave da sugestão. As faixas de um favorecido têm menores valores separados por mais de 15%,
 * logo caem em degraus diferentes e nunca colidem. Ocorrência nova na faixa não a muda.
 */
export function suggestionKey(accountId: string, payee: string, lowestCents: number): string {
  return hash(accountId, payee, valueBucket(lowestCents))
}

/**
 * Impressões dos valores cobrados na faixa, por nome e por estabelecimento. Faixas simultâneas
 * não repetem valor; é por elas que a dispensa reencontra a sugestão quando a chave muda
 * (histórico mais barato importado, estabelecimento vinculado depois).
 */
function valueFingerprints(identity: string, rows: readonly RecurrenceTxn[]): string[] {
  return rows.flatMap((row) =>
    [identity, payeeKey(originalText(row))]
      .filter(Boolean)
      .map((alias) => hash(row.accountId, alias, 'valor', Math.abs(row.amountCents))),
  )
}

/** Cobranças por favorecido e conta: com `merchantId` ele é a base; sem ele, o nome. */
function payeeGroups(
  txns: readonly RecurrenceTxn[],
  today: string,
): Array<{ identity: string; rows: RecurrenceTxn[] }> {
  const candidates = txns
    .filter((txn) => isCandidate(txn) && txn.date <= today)
    .map((txn) => ({ txn, payee: payeeKey(originalText(txn)) }))
  // Cobrança ainda sem estabelecimento acompanha as de mesmo nome, se apontarem para um só.
  const merchantsOf = new Map<string, Set<string>>()
  for (const { txn, payee } of candidates) {
    if (!txn.merchantId || payee === '') continue
    const key = `${txn.accountId}\u0000${payee}`
    merchantsOf.set(key, (merchantsOf.get(key) ?? new Set()).add(txn.merchantId))
  }
  const groups = new Map<string, { identity: string; rows: RecurrenceTxn[] }>()
  for (const { txn, payee } of candidates) {
    const inherited = merchantsOf.get(`${txn.accountId}\u0000${payee}`)
    const merchantId = txn.merchantId ?? (inherited?.size === 1 ? [...inherited][0] : null)
    const identity = merchantId ? `merchant:${merchantId}` : payee
    if (identity === '') continue
    const key = `${txn.accountId}\u0000${identity}`
    const group = groups.get(key) ?? { identity, rows: [] }
    group.rows.push(txn)
    groups.set(key, group)
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, group]) => group)
}

/** Mediana sem arredondar (1,5 cobrança por mês é mais que 1). */
function middleCount(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  if (sorted.length === 0) return 0
  return (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[sorted.length >> 1]!) / 2
}

/** Várias cobranças por mês no favorecido, somando as faixas, na janela recente. */
function isFrequentPayee(rows: readonly RecurrenceTxn[], lastData: string): boolean {
  const first = addMonthsToMonth(monthOf(lastData), 1 - SUGGESTION_WINDOW_MONTHS)
  const perMonth = new Map<string, number>()
  for (const row of rows) {
    const month = monthOf(row.date)
    if (month >= first) perMonth.set(month, (perMonth.get(month) ?? 0) + 1)
  }
  return middleCount([...perMonth.values()]) > MAX_PAYEE_CHARGES_PER_MONTH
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
  if (middleCount(bestCounts) > 1) return null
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

/** Em favorecido frequente, assinatura é preço fixo com no máximo uma cobrança por mês. */
function isFixedPrice(band: readonly RecurrenceTxn[], used: readonly RecurrenceTxn[]): boolean {
  const values = used.map((row) => Math.abs(row.amountCents))
  if (Math.max(...values) * 100 > Math.min(...values) * (100 + FIXED_PRICE_TOLERANCE_PCT)) {
    return false
  }
  const perMonth = new Map<string, number>()
  for (const row of band) {
    const month = monthOf(row.date)
    perMonth.set(month, (perMonth.get(month) ?? 0) + 1)
  }
  return middleCount([...perMonth.values()]) <= 1
}

/** As faixas do favorecido que se repetem, cada uma com o seu padrão. */
function recurringBands(rows: readonly RecurrenceTxn[], lastData: string) {
  const found = valueBands(rows).flatMap((band) => {
    const pattern = monthlyPattern(band, lastData) ?? annualPattern(band, lastData)
    return pattern ? [{ band, pattern }] : []
  })
  if (!isFrequentPayee(rows, lastData)) return found
  const fixed = found.filter(({ band, pattern }) => isFixedPrice(band, pattern.used))
  return fixed.length > MAX_FIXED_BANDS_PER_FREQUENT_PAYEE ? [] : fixed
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

  const suggestions: RecurrenceSuggestion[] = []
  for (const group of payeeGroups(txns, opts.today)) {
    const accountId = group.rows[0]!.accountId
    const last = lastData.get(accountId)!
    for (const { band: rows, pattern } of recurringBands(group.rows, last)) {
      const value = (row: RecurrenceTxn) => Math.abs(row.amountCents)
      const typical = median(pattern.used.map(value))
      const latest = pattern.used.at(-1)!
      const chave = suggestionKey(accountId, group.identity, value(rows[0]!))

      suggestions.push({
        chave,
        chaves: [...new Set([chave, ...valueFingerprints(group.identity, rows)])],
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

/**
 * Liga cada dispensa a no máximo uma sugestão (e vice-versa). Primeiro só pelas impressões de
 * valor: a que mais compartilha; no empate, a de mesma chave. A `chave` (faixa) só liga a dispensa
 * cujos valores não aparecem em sugestão alguma, porque outra faixa pode herdá-la.
 * Retorna chave da dispensa -> sugestão.
 */
export function matchDismissals<T extends Pick<RecurrenceSuggestion, 'chave' | 'chaves'>>(
  suggestions: readonly T[],
  dismissals: ReadonlyArray<{ chave: string; chaves: readonly string[] }>,
): Map<string, T> {
  const candidates = dismissals.flatMap((dismissal) => {
    const stored = new Set(dismissal.chaves)
    const byValue = suggestions.flatMap((suggestion) => {
      const shared = suggestion.chaves.filter(
        (key) => key !== suggestion.chave && stored.has(key),
      ).length
      return shared > 0 ? [{ dismissal, suggestion, shared }] : []
    })
    if (byValue.length > 0) return byValue
    return suggestions
      .filter((suggestion) => stored.has(suggestion.chave))
      .map((suggestion) => ({ dismissal, suggestion, shared: 0 }))
  })
  const same = (pair: (typeof candidates)[number]) =>
    pair.suggestion.chave === pair.dismissal.chave ? 1 : 0
  candidates.sort(
    (a, b) =>
      b.shared - a.shared ||
      same(b) - same(a) ||
      a.dismissal.chave.localeCompare(b.dismissal.chave) ||
      a.suggestion.chave.localeCompare(b.suggestion.chave),
  )
  const claims = new Map<string, T>()
  const taken = new Set<T>()
  for (const { dismissal, suggestion } of candidates) {
    if (claims.has(dismissal.chave) || taken.has(suggestion)) continue
    claims.set(dismissal.chave, suggestion)
    taken.add(suggestion)
  }
  return claims
}
