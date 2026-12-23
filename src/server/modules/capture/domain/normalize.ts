/** Normalização (sem acento, minúsculas) com mapa de índices para o texto original, e tokens. */

export type NormalizedText = {
  text: string
  /** Para cada unidade de `text`: início (inclusivo) do caractere de origem. */
  starts: number[]
  /** Para cada unidade de `text`: fim (exclusivo) do caractere de origem. */
  ends: number[]
}

export type Token = {
  /** Token normalizado, como digitado. */
  raw: string
  /** `raw` sem pontuação nas bordas: é o que se compara. */
  core: string
  /** Intervalo no texto ORIGINAL. */
  start: number
  end: number
}

const DIACRITICS = /\p{M}/gu

export function normalizeText(input: string): NormalizedText {
  let text = ''
  const starts: number[] = []
  const ends: number[] = []
  let offset = 0
  for (const char of input) {
    const end = offset + char.length
    const folded =
      char.charCodeAt(0) < 128
        ? char.toLowerCase()
        : char.normalize('NFD').replace(DIACRITICS, '').toLowerCase()
    if (folded === '') {
      // Acento solto (entrada já decomposta): pertence ao caractere anterior.
      if (ends.length > 0) ends[ends.length - 1] = end
    } else {
      for (let i = 0; i < folded.length; i++) {
        starts.push(offset)
        ends.push(end)
      }
      text += folded
    }
    offset = end
  }
  return { text, starts, ends }
}

/** Forma canônica para comparar nomes e apelidos: sem acento, minúscula, espaços colapsados. */
export function foldText(input: string): string {
  return normalizeText(input).text.trim().replace(/\s+/g, ' ')
}

/** Setas de transferência viram tokens próprios mesmo coladas (`pj->itau`). */
const TOKEN = /→|->|=>|(?:(?!->|=>)[^\s→])+/g
const LEADING_PUNCT = /^[([{"'“‘]+/
const TRAILING_PUNCT = /[)\]}"'”’.,;:!?]+$/

export function tokenize(input: string): Token[] {
  const normalized = normalizeText(input)
  return Array.from(normalized.text.matchAll(TOKEN), (match) => {
    const raw = match[0]
    const last = match.index + raw.length - 1
    return {
      raw,
      core: raw.replace(LEADING_PUNCT, '').replace(TRAILING_PUNCT, ''),
      start: normalized.starts[match.index],
      end: normalized.ends[last],
    }
  })
}
