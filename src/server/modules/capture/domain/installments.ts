/** Parcelamento: `10x`, `em 10 vezes`, `10x de 240`. */
import { matchAmountAt, type AmountResult } from './amount'
import type { Token } from './normalize'

export const DEFAULT_MAX_INSTALLMENTS = 48

export type InstallmentsMatch = {
  from: number
  to: number
  count: number
  /** Valor de cada parcela (`10x de 240`); null quando o valor do texto é o total. */
  per: AmountResult | null
}

const GLUED = /^(\d{1,4})(?:x|vezes)$/
const COUNT = /^\d{1,4}$/

/**
 * `isAccountAlias` desfaz a colisão do `x` solto: se `x` é apelido de conta, `10 x` é
 * valor + conta, não parcelamento.
 */
export function findInstallments(
  tokens: Token[],
  free: (i: number) => boolean,
  isAccountAlias: (word: string) => boolean,
): InstallmentsMatch | null {
  const core = (i: number): string | null => (i < tokens.length && free(i) ? tokens[i].core : null)

  for (let i = 0; i < tokens.length; i++) {
    const word = core(i)
    if (word === null) continue
    let count: number
    let to = i
    const glued = GLUED.exec(word)
    const unit = core(i + 1)
    if (glued) {
      count = Number(glued[1])
    } else if (COUNT.test(word) && (unit === 'vezes' || (unit === 'x' && !isAccountAlias('x')))) {
      count = Number(word)
      to = i + 1
    } else {
      continue
    }

    const from = i > 0 && core(i - 1) === 'em' ? i - 1 : i
    const perStart = core(to + 1) === 'de' ? to + 2 : to + 1
    const per = perStart < tokens.length ? matchAmountAt(tokens, perStart, free) : null
    return { from, to: per ? per.to : to, count, per: per ? per.result : null }
  }
  return null
}
