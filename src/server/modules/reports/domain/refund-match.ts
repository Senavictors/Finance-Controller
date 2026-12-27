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

/** Por que o par de empresa é claro. */
export type CompanyReason =
  | 'unico-gasto-do-valor'
  | 'nome-da-empresa'
  | 'mesma-contraparte-mesmo-dia'
export type CompanyDoubt = 'varios-gastos' | 'gasto-disputado'

export interface CompanyMatches {
  pairs: Array<{ refundId: string; expenseId: string; reason: CompanyReason }>
  doubtful: Array<{ refundId: string; expenseIds: string[]; reason: CompanyDoubt }>
  unpaired: string[]
}

/** Termos societários e do texto do banco: não identificam a empresa. */
const COMPANY_NOISE = new Set(
  'ltda sa me epp eireli tecnologia servicos comercio brasil instituicao pagamento pagamentos'.split(
    ' ',
  ),
)

const words = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !NOISE.has(word) && !COMPANY_NOISE.has(word))

/** O nome é o trecho logo depois de "Reembolso recebido pelo Pix". */
function companyWords(descriptions: ReadonlyArray<string | null>): Set<string> {
  return new Set(descriptions.flatMap((text) => words(text?.split(/\s+-\s+|:/)[1] ?? '')))
}

/**
 * Reembolso de empresa: gasto de mesmo valor, em qualquer conta, no mesmo dia ou até 10 dias
 * antes. Par claro é um candidato só (o nome da empresa só desempata) que nenhum outro reembolso
 * disputa.
 */
export function suggestCompanyPairs(
  refunds: readonly MatchSide[],
  expenses: readonly MatchExpense[],
): CompanyMatches {
  const result: CompanyMatches = { pairs: [], doubtful: [], unpaired: [] }
  for (const refund of [...refunds].sort(byDate)) {
    const found = expenses
      .filter((item) => fits({ ...refund, accountId: item.accountId }, item))
      .sort(byDate)
    if (found.length === 0) {
      result.unpaired.push(refund.id)
      continue
    }
    const name = companyWords(refund.descriptions)
    const named = found.filter((item) =>
      item.descriptions.some((text) => words(text ?? '').some((word) => name.has(word))),
    )
    const chosen = found.length === 1 ? found[0] : named.length === 1 ? named[0] : undefined
    if (chosen) {
      result.pairs.push({
        refundId: refund.id,
        expenseId: chosen.id,
        reason: found.length === 1 ? 'unico-gasto-do-valor' : 'nome-da-empresa',
      })
    } else {
      result.doubtful.push({
        refundId: refund.id,
        expenseIds: found.map((item) => item.id),
        reason: 'varios-gastos',
      })
    }
  }
  const claims = new Map<string, number>()
  for (const pair of result.pairs) claims.set(pair.expenseId, (claims.get(pair.expenseId) ?? 0) + 1)
  for (const pair of result.pairs.filter((item) => claims.get(item.expenseId)! > 1)) {
    result.doubtful.push({
      refundId: pair.refundId,
      expenseIds: [pair.expenseId],
      reason: 'gasto-disputado',
    })
  }
  result.pairs = result.pairs.filter((item) => claims.get(item.expenseId) === 1)
  return result
}

/** Começo que o banco põe antes do nome da contraparte. */
const COUNTERPARTY_PREFIX =
  /^(?:(?:transferencia (?:enviada|recebida)(?: pelo pix)?|pix (?:enviado|recebido|devolvido)(?: (?:de|para))?|compra no (?:debito|credito)|pagamento recebido(?: pelo pix)?|(?:estorno|reembolso|devolucao)(?: recebid[oa](?: pelo pix)?)?)\b[\s:-]*)+/

/** Terminações societárias, só no fim do nome: "SINTETICO APP LTDA" é "sintetico app". */
const COMPANY_SUFFIX = /(?: (?:ltda|me|epp|eireli|sa|s a))+$/

const plain = (segment: string) =>
  segment
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join(' ')

/**
 * O nome da contraparte: a descrição sem acento, caixa e o começo do banco, até o primeiro " - ",
 * sem pontuação. `detail` é o trecho seguinte quando tem cara de nome (sem número, que seria
 * documento): distingue lojas de mesmo nome.
 */
function counterparty(description: string): { name: string; detail: string } {
  const [first, second = ''] = description
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
    .replace(COUNTERPARTY_PREFIX, '')
    .split(/\s+-\s+/)
  return {
    name: plain(first!).replace(COMPANY_SUFFIX, ''),
    detail: /\d/.test(second) ? '' : plain(second),
  }
}

/**
 * Mesma contraparte: o nome INTEIRO do reembolso é o nome do gasto ou, tendo duas palavras ou
 * mais, aparece nele em palavras inteiras e seguidas (aí com 5 caracteres ou mais). Uma palavra só
 * casa por igualdade: nomes diferentes começam igual. Trechos seguintes diferentes não casam.
 */
export function sameCounterparty(
  refund: ReadonlyArray<string | null>,
  expense: ReadonlyArray<string | null>,
): boolean {
  const others = expense.map((text) => counterparty(text ?? ''))
  return refund.some((text) => {
    const { name, detail } = counterparty(text ?? '')
    return (
      name.length >= 2 &&
      others.some(
        (other) =>
          (other.name === name || (name.includes(' ') && mentionsText(other.name, name))) &&
          (!detail || !other.detail || detail === other.detail),
      )
    )
  })
}

/**
 * Reembolso sem origem clara (FC2-EX-23): gasto da mesma conta, mesmo valor, mesmo dia e mesma
 * contraparte. Só há par com um gasto que combine e que nenhum outro reembolso dispute; o resto
 * não sai daqui e continua apenas listado.
 */
export function suggestSameDayPairs(
  refunds: readonly MatchSide[],
  expenses: readonly MatchExpense[],
): CompanyMatches['pairs'] {
  const pairs: CompanyMatches['pairs'] = []
  for (const refund of [...refunds].sort(byDate)) {
    const found = expenses.filter(
      (item) =>
        fits(refund, item) &&
        dayOf(item.date) === dayOf(refund.date) &&
        sameCounterparty(refund.descriptions, item.descriptions),
    )
    if (found.length !== 1) continue
    pairs.push({
      refundId: refund.id,
      expenseId: found[0]!.id,
      reason: 'mesma-contraparte-mesmo-dia',
    })
  }
  return pairs.filter(
    (pair) => pairs.filter((other) => other.expenseId === pair.expenseId).length === 1,
  )
}
