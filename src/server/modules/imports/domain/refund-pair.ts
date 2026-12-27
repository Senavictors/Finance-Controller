/**
 * Par de compra e estorno em conta que não é cartão (FC2-EX-20). Domínio puro: só vincula o que
 * não deixa dúvida.
 */

/** O estorno vale para compra do mesmo dia ou de até tantos dias antes. */
export const REFUND_WINDOW_DAYS = 7

export interface RefundSide {
  key: string
  accountId: string
  date: Date
  /** Centavos, em módulo. */
  amount: number
  /** Texto atual e, se houver, o original: basta um casar. */
  descriptions: ReadonlyArray<string | null>
}

const DAY_MS = 86_400_000
const dayOf = (date: Date) => Math.floor(date.getTime() / DAY_MS)

const words = (text: string) =>
  ` ${text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()} `

/** `outer` contém `inner` inteiro, em palavras (sem acento e caixa; mínimo de 5 letras). */
export function mentionsText(outer: string, inner: string): boolean {
  const needle = words(inner)
  return needle.trim().length >= 5 && words(outer).includes(needle)
}

/** A descrição do estorno contém a da compra inteira. */
function mentions(refund: RefundSide, purchase: RefundSide): boolean {
  return refund.descriptions.some(
    (outer) =>
      outer !== null &&
      purchase.descriptions.some((inner) => inner !== null && mentionsText(outer, inner)),
  )
}

/**
 * Estorno (`key`) -> compra (`key`). Sem ambiguidade: o estorno tem uma só compra possível e essa
 * compra só um estorno possível.
 */
export function pairRefunds(
  refunds: readonly RefundSide[],
  purchases: readonly RefundSide[],
): Map<string, string> {
  const options = refunds.map((refund) => ({
    refund,
    found: purchases.filter((purchase) => {
      const days = dayOf(refund.date) - dayOf(purchase.date)
      return (
        purchase.accountId === refund.accountId &&
        purchase.amount === refund.amount &&
        days >= 0 &&
        days <= REFUND_WINDOW_DAYS &&
        mentions(refund, purchase)
      )
    }),
  }))
  const wanted = new Map<string, number>()
  for (const { found } of options) {
    for (const purchase of found) wanted.set(purchase.key, (wanted.get(purchase.key) ?? 0) + 1)
  }
  return new Map(
    options.flatMap(({ refund, found }) =>
      found.length === 1 && wanted.get(found[0]!.key) === 1
        ? [[refund.key, found[0]!.key] as const]
        : [],
    ),
  )
}
