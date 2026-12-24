/**
 * Matching de um lançamento real com os `PLANNED` (ADR-020). Puro e determinístico; a
 * importação (F4-04) reaproveita.
 *
 * score = data (0,30 x (1 - dias / (tolerância + 1))) + valor (0,40 dentro da tolerância) +
 * merchant (0,30 x similaridade). Elimina: outra conta/usuário/destino, sinal oposto, fora da
 * janela de datas, previsto já casado (não `PLANNED`) ou de série inativa.
 */
import { merchantName } from '@/server/modules/reports'
import { diffDays } from './dates'

export const MATCH_THRESHOLD = 0.75
export const MATCH_MARGIN = 0.15
export const AMBIGUOUS_THRESHOLD = 0.5
export const MATCH_WEIGHTS = { date: 0.3, amount: 0.4, merchant: 0.3 } as const
export const DEFAULT_AMOUNT_TOLERANCE_PCT = 10

export interface MatchIncoming {
  id?: string
  userId?: string
  accountId: string
  /** Destino, quando é transferência. */
  toAccountId?: string | null
  date: string
  /** Centavos assinados. */
  amount: number
  description: string
  merchantId?: string | null
}

export interface MatchCandidate {
  id: string
  userId?: string
  accountId: string
  toAccountId?: string | null
  date: string
  amount: number
  /** Nome da série ou descrição do previsto. */
  name: string
  description?: string | null
  merchantId?: string | null
  merchantKey?: string | null
  status?: string
  seriesActive?: boolean
  dayTolerance: number
  amountTolerancePct: number
  /** Faixa (em módulo) de valor variável; substitui a tolerância percentual. */
  amountMinCents?: number | null
  amountMaxCents?: number | null
}

export interface ScoredCandidate {
  id: string
  score: number
  daysApart: number
  breakdown: { date: number; amount: number; merchant: number }
}

export type MatchDecision =
  | { status: 'MATCHED'; plannedId: string; candidates: ScoredCandidate[] }
  | { status: 'AMBIGUOUS'; plannedId: null; candidates: ScoredCandidate[] }
  | { status: 'NO_MATCH'; plannedId: null; candidates: ScoredCandidate[] }

/** Palavras que não identificam o estabelecimento. */
const STOPWORDS = new Set(
  (
    'a o e de da do das dos em com br ltda sa me conta pagamento pagto pag boleto pix debito ' +
    'credito compra fatura mensalidade assinatura parcela transferencia enviada recebida'
  ).split(' '),
)

export function merchantTokens(text: string): string[] {
  const tokens = merchantName(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t !== '' && !/^\d+$/.test(t))
  const meaningful = tokens.filter((t) => !STOPWORDS.has(t))
  return meaningful.length > 0 ? meaningful : tokens
}

/** 0..1: máximo entre Jaccard de tokens e "um é prefixo do outro" (4 letras ou mais). */
export function merchantSimilarity(a: string, b: string): number {
  const left = new Set(merchantTokens(a))
  const right = new Set(merchantTokens(b))
  if (left.size === 0 || right.size === 0) return 0
  const [shorter, longer] = [[...left].join(''), [...right].join('')].sort(
    (x, y) => x.length - y.length,
  ) as [string, string]
  if (shorter === longer || (shorter.length >= 4 && longer.startsWith(shorter))) return 1
  const shared = [...left].filter((t) => right.has(t)).length
  return shared / (left.size + right.size - shared)
}

const round = (value: number): number => Math.round(value * 10_000) / 10_000

function amountFits(incoming: number, candidate: MatchCandidate): boolean {
  const { amountMinCents: min, amountMaxCents: max } = candidate
  if (min != null && max != null) {
    return Math.abs(incoming) >= min && Math.abs(incoming) <= max
  }
  return (
    Math.abs(incoming - candidate.amount) * 100 <=
    Math.abs(candidate.amount) * candidate.amountTolerancePct
  )
}

function eligible(incoming: MatchIncoming, candidate: MatchCandidate): boolean {
  return (
    candidate.id !== incoming.id &&
    candidate.accountId === incoming.accountId &&
    (candidate.toAccountId ?? null) === (incoming.toAccountId ?? null) &&
    (!candidate.userId || !incoming.userId || candidate.userId === incoming.userId) &&
    (candidate.status ?? 'PLANNED') === 'PLANNED' &&
    candidate.seriesActive !== false &&
    Math.sign(candidate.amount) === Math.sign(incoming.amount)
  )
}

function score(incoming: MatchIncoming, candidate: MatchCandidate): ScoredCandidate | null {
  const daysApart = Math.abs(diffDays(candidate.date, incoming.date))
  if (daysApart > candidate.dayTolerance) return null

  const sameMerchant = !!incoming.merchantId && incoming.merchantId === candidate.merchantId
  const similarity = sameMerchant
    ? 1
    : Math.max(
        ...[candidate.merchantKey, candidate.name, candidate.description].map((text) =>
          text ? merchantSimilarity(incoming.description, text) : 0,
        ),
      )
  const breakdown = {
    date: round(MATCH_WEIGHTS.date * (1 - daysApart / (candidate.dayTolerance + 1))),
    amount: amountFits(incoming.amount, candidate) ? MATCH_WEIGHTS.amount : 0,
    merchant: round(MATCH_WEIGHTS.merchant * similarity),
  }
  return {
    id: candidate.id,
    score: round(breakdown.date + breakdown.amount + breakdown.merchant),
    daysApart,
    breakdown,
  }
}

export function matchPlanned(
  incoming: MatchIncoming,
  candidates: readonly MatchCandidate[],
): MatchDecision {
  const scored = candidates
    .filter((c) => eligible(incoming, c))
    .map((c) => score(incoming, c))
    .filter((s): s is ScoredCandidate => s !== null && s.score >= AMBIGUOUS_THRESHOLD)
    .sort((a, b) => b.score - a.score || a.daysApart - b.daysApart || a.id.localeCompare(b.id))

  const best = scored[0]
  if (!best) return { status: 'NO_MATCH', plannedId: null, candidates: [] }
  const margin = round(best.score - (scored[1]?.score ?? 0))
  if (best.score >= MATCH_THRESHOLD && margin >= MATCH_MARGIN) {
    return { status: 'MATCHED', plannedId: best.id, candidates: scored }
  }
  return { status: 'AMBIGUOUS', plannedId: null, candidates: scored }
}
