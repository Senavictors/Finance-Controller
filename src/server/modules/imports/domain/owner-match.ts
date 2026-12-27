/**
 * A contraparte da linha é o próprio dono? (FC2-EX-21). Decide sobre o texto ORIGINAL do banco,
 * antes da remoção de dados sensíveis, e devolve só o veredito: nada do trecho é guardado.
 *
 * Bate quando: (a) a linha traz um CNPJ cadastrado (só os dígitos contam); ou (b) um trecho da
 * linha (separado por " - "), tiradas as palavras de transferência, datas e documentos, é IGUAL a
 * um nome cadastrado, ignorando caixa, acentos, pontuação e espaços. Nunca por pedaço de nome:
 * "TITULAR" não casa com "TITULAR DA SILVA LTDA". Domínio puro.
 */
import { getBrand, matchBrand } from '@/lib/brands/registry'
import { indicatesTransfer } from '@/server/modules/matching/domain/detect'
import type { OwnerIdentifiers } from '@/server/modules/owner-identifiers/domain/identifiers'

export interface OwnerMatch {
  by: 'CNPJ' | 'NAME'
  /** Marca do banco que a linha cita; `'UNKNOWN'`: cita um que não reconhecemos; `null`: nenhum. */
  institution: string | null
}

/** O que substitui o nome e o CNPJ do dono em tudo que é gravado ou respondido. */
export const OWN_PLACEHOLDER = 'conta própria'

const CNPJ = /(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g
const MASKED_DOCUMENT = /[\d•*xX]{3}\.\d{3}\.\d{3}-[\d•*xX]{2}/g
const SEGMENTS = /\s+[-–—|]\s+/
const VOCABULARY =
  /^(PIX|TED|DOC|TEF|TRANSF\w*|ENVIAD[AO]|RECEBID[AO]|PELO|PELA|VIA|PARA|DE|DO|DA|EM|QRS?|ELET\w*|REM|DES|ESTORNO)$/
const TRAILING = /^(\d+|PIX|TED|DOC)$/
/** Sufixo societário: "NOME - ME" é outra entidade, não o dono. */
const COMPANY_SUFFIX = /^(ME|MEI|EPP|LTDA|EIRELI|SA|S A)( (ME|MEI|EPP|LTDA|EIRELI|SA|S A))*$/
const INSTITUTION = /\b(BANCO|BCO|AGENCIA|PAGAMENTOS|COOPERATIVA|INSTITUICAO|S A|IP)\b/

/** Mesmo comprimento do texto em NFC, para achar no original o trecho que casou. */
const fold = (char: string) => {
  const base = char.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
  return /^[A-Z0-9]$/.test(base) ? base : ' '
}
const words = (text: string) =>
  Array.from(text.normalize('NFC'), fold).join('').split(' ').filter(Boolean)

const digitsOf = (text: string) => text.replace(/\D/g, '')

function core(segment: string, identifiers: OwnerIdentifiers): string {
  const found = words(segment.replace(CNPJ, ' ').replace(MASKED_DOCUMENT, ' '))
  // Raiz do CNPJ do próprio dono antes do nome ("NN.NNN.NNN NOME").
  const head = found.slice(0, 3)
  if (
    head.length === 3 &&
    /^\d{2} \d{3} \d{3}$/.test(head.join(' ')) &&
    identifiers.cnpjs.some((cnpj) => cnpj.startsWith(head.join('')))
  ) {
    found.splice(0, 3)
  }
  while (found.length > 0 && (VOCABULARY.test(found[0]!) || /^\d+$/.test(found[0]!))) found.shift()
  while (found.length > 0 && TRAILING.test(found[found.length - 1]!)) found.pop()
  return found.join(' ')
}

const namesOf = (identifiers: OwnerIdentifiers) =>
  new Set(identifiers.names.map((name) => words(name).join(' ')).filter(Boolean))

const isSuffix = (segment: string | undefined) =>
  segment !== undefined &&
  COMPANY_SUFFIX.test(
    words(segment.replace(CNPJ, ' ').replace(MASKED_DOCUMENT, ' '))
      .filter((word) => !/^\d+$/.test(word))
      .join(' '),
  )

/** Algum trecho é o nome do dono, sem sufixo societário logo depois. */
const namesOwner = (text: string, identifiers: OwnerIdentifiers) =>
  text
    .split(SEGMENTS)
    .some((segment, index, all) => namedSegment(segment, identifiers) && !isSuffix(all[index + 1]))

const hasCnpj = (text: string, identifiers: OwnerIdentifiers) =>
  (text.match(CNPJ) ?? []).some((found) => identifiers.cnpjs.includes(digitsOf(found)))

function namedSegment(segment: string, identifiers: OwnerIdentifiers): boolean {
  const names = namesOf(identifiers)
  return names.size > 0 && names.has(core(segment, identifiers))
}

function institutionOf(text: string, identifiers: OwnerIdentifiers): string | null {
  let unknown = false
  for (const segment of text.split(SEGMENTS).slice(1)) {
    if (namedSegment(segment, identifiers)) continue
    const brand = matchBrand(segment)
    if (brand && getBrand(brand)?.category === 'bank') return brand
    if (INSTITUTION.test(words(segment).join(' '))) unknown = true
  }
  return unknown ? 'UNKNOWN' : null
}

/** `null` quando a linha não é de transferência/Pix/TED ou a contraparte não é o dono. */
export function matchOwner(original: string, identifiers: OwnerIdentifiers): OwnerMatch | null {
  if (!indicatesTransfer(original)) return null
  const by = hasCnpj(original, identifiers)
    ? 'CNPJ'
    : namesOwner(original, identifiers)
      ? 'NAME'
      : null
  return by ? { by, institution: institutionOf(original, identifiers) } : null
}

/** Troca o nome inteiro, onde estiver como palavras completas. */
function replaceName(text: string, name: string): string {
  const source = text.normalize('NFC')
  const chars = Array.from(source)
  const folded = chars.map(fold).join('')
  const pattern = words(name).join(' +')
  if (!pattern) return source
  let result = ''
  let from = 0
  for (const match of folded.matchAll(new RegExp(`(?<![A-Z0-9])${pattern}(?![A-Z0-9])`, 'g'))) {
    result += chars.slice(from, match.index).join('') + OWN_PLACEHOLDER
    from = match.index + match[0].length
  }
  return result + chars.slice(from).join('')
}

/**
 * Tira o CNPJ cadastrado e, quando um trecho é o próprio dono, o nome. Um terceiro cujo nome só
 * contém o do dono fica como está; `anywhere` troca mesmo assim (amostra de planilha).
 */
export function scrubOwner(
  text: string,
  identifiers: OwnerIdentifiers,
  opts: { anywhere?: boolean } = {},
): string {
  let result = text.replace(CNPJ, (found) =>
    identifiers.cnpjs.includes(digitsOf(found)) ? OWN_PLACEHOLDER : found,
  )
  const named = opts.anywhere || namesOwner(result, identifiers)
  if (named) {
    for (const name of identifiers.names) result = replaceName(result, name)
  }
  return result
}

/** Aplica `scrubOwner` a descrições e mensagens de um resultado, e o apelido aos identificadores. */
export function scrubResult(
  value: unknown,
  identifiers: OwnerIdentifiers,
  alias: ReadonlyMap<string, string>,
): void {
  if (Array.isArray(value)) {
    for (const item of value) scrubResult(item, identifiers, alias)
    return
  }
  if (!value || typeof value !== 'object' || value instanceof Date) return
  const record = value as Record<string, unknown>
  for (const [key, item] of Object.entries(record)) {
    if (typeof item !== 'string') scrubResult(item, identifiers, alias)
    else if (key === 'externalId') record[key] = alias.get(item) ?? item
    else if (key === 'description' || key === 'message' || key === 'name') {
      record[key] = scrubOwner(item, identifiers)
    }
  }
}
