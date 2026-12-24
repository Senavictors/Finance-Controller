/**
 * Regex escrita pelo dono é vetor de ReDoS. Recusa o que costuma explodir (quantificador sobre
 * grupo que já tem quantificador ou alternativa, referência anterior, muitos quantificadores
 * abertos) e só executa sobre textos curtos. `?` também é quantificador: `(a?a?)+` e `a?a?a?...` explodem.
 */
export const MAX_REGEX_LENGTH = 200
export const MAX_REGEX_INPUT = 300
// Três quantificadores abertos já levam segundos sobre 300 caracteres (`a*a*a*b`).
const MAX_OPEN_QUANTIFIERS = 2
/** Orçamento total de pontos de escolha: quantificadores, opcionais e grupos com escolha. */
const MAX_CHOICE_POINTS = 5

/** Devolve o motivo da recusa, ou `null` quando o padrão é aceitável. */
export function regexProblem(pattern: string): string | null {
  if (pattern.length > MAX_REGEX_LENGTH) return `Regex com mais de ${MAX_REGEX_LENGTH} caracteres.`
  if (/\\[1-9]|\\k</.test(pattern)) return 'Regex com referência anterior não é aceita.'

  const risky = 'Regex com quantificadores aninhados não é aceita.'
  // Um item por grupo aberto: o grupo tem quantificador ou alternativa?
  const groups: boolean[] = []
  let open = 0
  let choices = 0
  let inClass = false
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i]!
    if (char === '\\') {
      i += 1
    } else if (inClass) {
      inClass = char !== ']'
    } else if (char === '[') {
      inClass = true
    } else if (char === '(') {
      groups.push(false)
      if (pattern[i + 1] === '?') i += 1
    } else if (char === ')') {
      const variable = groups.pop() ?? false
      if (variable && /^[*+{]/.test(pattern.slice(i + 1))) return risky
      if (variable) choices += 1
      if (variable && groups.length > 0) groups[groups.length - 1] = true
    } else if (char === '|' || char === '*' || char === '+' || char === '?' || char === '{') {
      if (groups.length > 0) groups[groups.length - 1] = true
      // `{4}` tem largura fixa: não cria ponto de escolha.
      const fixed = char === '{' && /^\{\d+\}/.test(pattern.slice(i))
      if (char !== '|' && !fixed) choices += 1
      if (char !== '|' && char !== '?' && !fixed) open += 1
      // `*?`, `+?` e `??` (preguiçoso) são um quantificador só.
      if ('*+?'.includes(char) && pattern[i + 1] === '?') i += 1
    }
  }
  if (open > MAX_OPEN_QUANTIFIERS || choices > MAX_CHOICE_POINTS) {
    return 'Regex com quantificadores demais.'
  }
  try {
    new RegExp(pattern, 'i')
  } catch {
    return 'Regex inválida.'
  }
  return null
}
