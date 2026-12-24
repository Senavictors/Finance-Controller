/**
 * "Sempre usar esta categoria": decide se a chave de estabelecimento (duas palavras) é ampla demais
 * para virar regra e, nesse caso, procura na descrição uma parte que identifique a contraparte.
 * Domínio puro.
 */
import { cleanBankDescription } from '@/server/modules/merchants/domain/clean-bank-description'

import { fold } from './conditions'

/** Palavra de operação bancária: sozinha na chave já a torna ampla ("ted enviada"). */
const OPERATION_WORDS: ReadonlySet<string> = new Set(
  'transferencia transf pix ted doc boleto pagamento pagto pgto saque deposito tarifa enviado enviada recebido recebida'.split(
    ' ',
  ),
)

/** Palavras que não identificam ninguém. */
const GENERIC_WORDS: ReadonlySet<string> = new Set([
  ...OPERATION_WORDS,
  ...'a o e de da do dos das em no na para por pelo pela via com entre pag compra debito credito cartao conta contas corrente poupanca banco bancaria bancario cobranca titulo efetuado efetuada realizado realizada automatico estorno devolucao qr code codigo agencia cpf cnpj br'.split(
    ' ',
  ),
  ...'reembolso convenio internet banking eletronico eletronica online banco24horas caixa valor adicionado ajuste juros mora multa iof tarifa encargos rendimento resgate aplicacao recebido recebida enviado enviada agendado agendada'.split(
    ' ',
  ),
])

/**
 * Instituições e sufixos societários: acompanham um nome próprio, mas não identificam ninguém
 * quando são tudo o que sobra ("BANCO DO BRASIL SA").
 */
const WEAK_WORDS: ReadonlySet<string> = new Set(
  'brasil economica federal itau bradesco santander nubank inter ltda me eireli epp sa s'.split(
    ' ',
  ),
)

const wordsOf = (text: string) => [...text.matchAll(/[\p{L}\p{N}]+/gu)]
const isSpecific = (word: string) => !GENERIC_WORDS.has(fold(word)) && /\p{L}/u.test(word)
const isStrong = (word: string) => isSpecific(word) && !WEAK_WORDS.has(fold(word))

export function isGenericMerchantKey(key: string): boolean {
  const words = wordsOf(fold(key)).map((match) => match[0])
  if (words.some((word) => OPERATION_WORDS.has(word))) return true
  return words.filter(isStrong).join('').replace(/\P{L}/gu, '').length < 3
}

/**
 * Trecho da descrição que identifica a contraparte, para `rawDescription contains`. Só olha o
 * primeiro segmento com palavra própria (os seguintes costumam ser o banco de destino). Exige duas
 * palavras próprias ou 8 letras; sem isso devolve `null`.
 */
export function specificPartOf(raw: string): string | null {
  for (const segment of raw.split(/\s+-\s+|\s*[|•:]\s*|-{2,}/)) {
    if (!wordsOf(segment).some((match) => isSpecific(match[0]))) continue
    const cleaned = cleanBankDescription(segment).cleaned
    const words = wordsOf(cleaned).filter((match) => isSpecific(match[0]))
    const strong = words.filter((match) => isStrong(match[0]))
    if (strong.length === 0) return null
    const last = words[words.length - 1]!
    const part = cleaned.slice(words[0]!.index, last.index + last[0].length)
    const letters = strong.reduce((sum, match) => sum + match[0].replace(/\P{L}/gu, '').length, 0)
    if (strong.length < 2 && letters < 8) return null
    // A limpeza pode reescrever o texto; a regra só vale se o trecho existir na descrição.
    return fold(raw).includes(fold(part)) ? part : null
  }
  return null
}
