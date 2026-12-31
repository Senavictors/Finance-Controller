/**
 * Finalidade do gasto de transporte, lida e gravada nas tags do lançamento (RN-01; ADR-034).
 * Compara sem diferenciar maiúsculas e sem espaços nas pontas.
 */
export type Purpose = 'WORK' | 'PERSONAL'

const PURPOSE_TAGS: Record<Purpose, string> = { WORK: 'trabalho', PERSONAL: 'pessoal' }

/** Todas as tags com significado; `lazer` é lida como `pessoal`. */
const PURPOSE_OF_TAG = new Map<string, Purpose>([
  [PURPOSE_TAGS.WORK, 'WORK'],
  [PURPOSE_TAGS.PERSONAL, 'PERSONAL'],
  ['lazer', 'PERSONAL'],
])

const purposeOfTag = (tag: string) => PURPOSE_OF_TAG.get(tag.trim().toLowerCase())

/** `null` é "a marcar": nenhuma tag de finalidade, ou as duas finalidades ao mesmo tempo. */
export function purposeOf(tags: readonly string[]): Purpose | null {
  const found = new Set<Purpose>()
  for (const tag of tags) {
    const purpose = purposeOfTag(tag)
    if (purpose) found.add(purpose)
  }
  return found.size === 1 ? [...found][0]! : null
}

/** As demais tags ficam; as de finalidade saem e entra só a escolhida (`null` só limpa). */
export function withPurpose(tags: readonly string[], purpose: Purpose | null): string[] {
  const others = tags.filter((tag) => !purposeOfTag(tag))
  return purpose ? [...others, PURPOSE_TAGS[purpose]] : others
}
