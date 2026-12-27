/**
 * Sugere pares estorno e gasto para lançamentos antigos (FC2-EX-22). Domínio puro. Só o que não
 * deixa dúvida vira par; o resto é listado para o dono escolher.
 */
import { mentionsText } from '@/server/modules/imports/domain/refund-pair'
import { merchantName } from '@/server/modules/reports/domain/merchant'

/** O gasto é do mesmo dia do estorno ou de até tantos dias antes. */
export const REFUND_MATCH_WINDOW_DAYS = 10

/** Palavras que não identificam o estabelecimento. */
const NOISE = new Set(
  'estorno estornado estornada reembolso devolucao cancelamento compra de da do no na em pelo pix credito debito recebido parcela'.split(
    ' ',
  ),
)

export interface MatchSide {
  id: string
  accountId: string
  date: Date
  /** Centavos, em módulo. */
  amount: number
  /** Texto atual e, se houver, o original: vale o melhor. */
  descriptions: ReadonlyArray<string | null>
}

export interface MatchExpense extends MatchSide {
  /** Quanto ainda pode voltar deste gasto. */
  remaining: number
}

export type DoubtReason = 'varias-cobrancas' | 'descricao-diferente'

export interface RefundMatches {
  pairs: Array<{ refundId: string; expenseId: string }>
  doubtful: Array<{ refundId: string; expenseIds: string[]; reason: DoubtReason }>
  unpaired: string[]
}

const DAY_MS = 86_400_000
const dayOf = (date: Date) => Math.floor(date.getTime() / DAY_MS)

function identity(text: string): string {
  return merchantName(text)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word && !NOISE.has(word))
    .join(' ')
}

/**
 * 2: mesmo estabelecimento (nome normalizado igual); 1: um nome contém o outro inteiro (mínimo de
 * 5 letras); 0: não dá para dizer que é o mesmo.
 */
export function descriptionScore(
  a: ReadonlyArray<string | null>,
  b: ReadonlyArray<string | null>,
): 0 | 1 | 2 {
  let best: 0 | 1 = 0
  for (const left of a) {
    for (const right of b) {
      if (!left || !right) continue
      const [x, y] = [identity(left), identity(right)]
      if (!x || !y) continue
      if (x === y) return 2
      if (mentionsText(x, y) || mentionsText(y, x)) best = 1
    }
  }
  return best
}

const byDate = (a: MatchSide, b: MatchSide) =>
  a.date.getTime() - b.date.getTime() || a.id.localeCompare(b.id)

function fits(refund: MatchSide, expense: MatchExpense): boolean {
  const days = dayOf(refund.date) - dayOf(expense.date)
  return (
    expense.accountId === refund.accountId &&
    expense.amount === refund.amount &&
    expense.remaining >= refund.amount &&
    days >= 0 &&
    days <= REFUND_MATCH_WINDOW_DAYS
  )
}

/**
 * Cada estorno vai para um gasto só e cada gasto recebe no máximo um estorno (o valor é o mesmo).
 * Os estornos que disputam as mesmas cobranças formam um grupo: com cobranças de sobra, há dúvida;
 * senão, do estorno mais novo para o mais antigo, cada um fica com a cobrança mais próxima.
 */
export function suggestRefundPairs(
  refunds: readonly MatchSide[],
  expenses: readonly MatchExpense[],
): RefundMatches {
  const ordered = [...refunds].sort(byDate)
  const eligible = new Map(
    ordered.map((refund) => [refund.id, expenses.filter((item) => fits(refund, item))]),
  )
  const similar = new Map(
    ordered.map((refund) => {
      const scored = eligible
        .get(refund.id)!
        .map((item) => ({ item, score: descriptionScore(refund.descriptions, item.descriptions) }))
      const top = Math.max(0, ...scored.map((entry) => entry.score))
      const found = top > 0 ? scored.filter((entry) => entry.score === top) : []
      return [refund.id, found.map((entry) => entry.item).sort(byDate)] as const
    }),
  )

  const result: RefundMatches = { pairs: [], doubtful: [], unpaired: [] }
  const used = new Set<string>()
  const grouped = new Set<string>()
  for (const start of ordered) {
    if (grouped.has(start.id) || similar.get(start.id)!.length === 0) continue
    const members = [start]
    const charges = new Set<string>()
    grouped.add(start.id)
    for (let at = 0; at < members.length; at += 1) {
      for (const charge of similar.get(members[at]!.id)!) {
        if (charges.has(charge.id)) continue
        charges.add(charge.id)
        for (const other of ordered) {
          if (grouped.has(other.id)) continue
          if (similar.get(other.id)!.some((item) => item.id === charge.id)) {
            grouped.add(other.id)
            members.push(other)
          }
        }
      }
    }
    if (charges.size > members.length) {
      for (const member of members) {
        result.doubtful.push({
          refundId: member.id,
          expenseIds: similar.get(member.id)!.map((item) => item.id),
          reason: 'varias-cobrancas',
        })
      }
      continue
    }
    for (const member of [...members].sort(byDate).reverse()) {
      const chosen = [...similar.get(member.id)!].reverse().find((item) => !used.has(item.id))
      if (!chosen) {
        result.unpaired.push(member.id)
        continue
      }
      used.add(chosen.id)
      result.pairs.push({ refundId: member.id, expenseId: chosen.id })
    }
  }

  for (const refund of ordered) {
    if (grouped.has(refund.id)) continue
    const left = eligible
      .get(refund.id)!
      .filter((item) => !used.has(item.id))
      .sort(byDate)
    if (left.length === 0) result.unpaired.push(refund.id)
    else {
      result.doubtful.push({
        refundId: refund.id,
        expenseIds: left.map((item) => item.id),
        reason: 'descricao-diferente',
      })
    }
  }
  return result
}
