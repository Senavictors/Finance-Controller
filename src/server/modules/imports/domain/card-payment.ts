/**
 * Saída da conta que é pagamento de cartão (FC2-EX-20): a linha "Pagamento de fatura" ou um Pix,
 * TED ou boleto cuja contraparte é a instituição de um cartão do dono. A instituição é
 * reconhecida pelo registro de marcas (`matchBrand`), o mesmo das telas. Domínio puro.
 */
import { matchBrand } from '@/lib/brands/registry'

import { inferNonSpendingKind } from './file/classify'

const PAYING = /\b(PIX|TED|DOC|BOLETO|TRANSF\w*|PAGAMENTO|PAGTO|PGTO)\b/

/** Palavras de razão social que podem vir depois do nome do banco. */
const CORPORATE = new Set(
  (
    's a sa ip ltda holding unibanco financeira instituicao de pagamento multiplo credito ' +
    'financiamento investimento cartoes cartao bank'
  ).split(' '),
)

/** Primeira palavra de nomes de banco que sozinha não diz a marca. */
const BANK_OPENERS = new Set(['banco', 'bco', 'nu'])

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** A marca do cartão: o emissor cadastrado ou, sem ele, a marca reconhecida no nome da conta. */
export function cardBrandOf(card: { name: string; issuerKey?: string | null }): string | null {
  return card.issuerKey || matchBrand(card.name)
}

/**
 * Marca da contraparte, só quando ela é a própria instituição. Vale o trecho logo depois do
 * primeiro " - " ("Transferência enviada pelo Pix - BANCO X S.A."): o banco de quem recebe, que
 * o extrato escreve mais adiante, não conta.
 */
export function counterpartyBrand(description: string): string | null {
  const [head, counterparty] = description.split(/\s+-\s+/)
  if (!head || !counterparty || !PAYING.test(plain(head).toUpperCase())) return null
  const words = plain(counterparty)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
  // O nome tem de começar pela marca ("Loja Inter" não é o banco) e acabar em razão social.
  const brandAt = matchBrand(words.join(' '))
  if (!brandAt) return null
  if (!BANK_OPENERS.has(words[0]!) && matchBrand(`${words[0]} `) !== brandAt) return null
  // O menor começo que já diz a marca; o que sobra não pode ser mais nome.
  for (let size = 1; size <= Math.min(3, words.length); size += 1) {
    if (matchBrand(`${words.slice(0, size).join(' ')} `) !== brandAt) continue
    return words.slice(size).every((word) => CORPORATE.has(word)) ? brandAt : null
  }
  return null
}

export const isCardPaymentLine = (description: string) =>
  inferNonSpendingKind(description, false) === 'CARD_PAYMENT'
