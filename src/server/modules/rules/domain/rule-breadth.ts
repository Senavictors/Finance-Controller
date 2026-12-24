/**
 * Guarda de amplitude do "sempre usar esta categoria": mede quantas contrapartes diferentes a regra
 * candidata pegaria nos lançamentos que já existem. Não depende de lista de palavras. Domínio puro.
 */
import { cleanBankDescription } from '@/server/modules/merchants/domain/clean-bank-description'
import { normalizeMerchantKey } from '@/server/modules/merchants/domain/normalize-merchant'

import { fold, matches } from './conditions'
import type { Condition } from './types'

/** Contrapartes além da original que a regra ainda pode pegar. */
export const MAX_OTHER_COUNTERPARTS = 2
const MAX_EXAMPLES = 3

export interface RuleBreadth {
  tooBroad: boolean
  /** Lançamentos de outras contrapartes que a regra pegaria. */
  transactions: number
  /** Descrições limpas diferentes da original entre eles. */
  counterparts: number
  /** Até 3 descrições, uma por contraparte. */
  examples: string[]
}

/** Número de documento, data e parcela não fazem outra contraparte. */
const counterpartOf = (description: string) => {
  const cleaned = fold(cleanBankDescription(description).cleaned)
  return cleaned.replace(/[^a-z]+/g, ' ').trim() || cleaned
}

export function assessRuleBreadth(
  condition: Condition,
  originDescription: string,
  descriptions: readonly string[],
): RuleBreadth {
  const origin = counterpartOf(originDescription)
  const others = new Map<string, string>()
  let transactions = 0
  for (const description of descriptions) {
    const caught = matches(condition, {
      rawDescription: description,
      merchantKey: normalizeMerchantKey(cleanBankDescription(description).cleaned),
      // A condição candidata só olha o texto.
      amountCents: 0,
      accountId: '',
      kind: '',
      direction: 'out',
    })
    if (!caught) continue
    const counterpart = counterpartOf(description)
    if (counterpart === origin) continue
    transactions += 1
    if (!others.has(counterpart)) others.set(counterpart, description)
  }
  return {
    tooBroad: others.size > MAX_OTHER_COUNTERPARTS,
    transactions,
    counterparts: others.size,
    examples: [...others.values()].slice(0, MAX_EXAMPLES),
  }
}
