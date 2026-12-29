/**
 * Erro das rotas `{ error, code, details? }` distribuído pelos campos de um formulário. `details`
 * é o `fieldErrors` do Zod (ou o das regras de domínio): nome do campo no corpo -> mensagens.
 */

export interface ApiFailure {
  error: string
  details?: unknown
}

export type FieldErrors = Partial<Record<string, string>>

export interface PlacedErrors {
  fields: FieldErrors
  /** O que não tem campo na tela; `null` quando tudo ficou nos campos. */
  message: string | null
}

/** Mensagem padrão do Zod (em inglês) de um schema sem texto próprio nunca chega à tela. */
export function ptMessage(message: string): string {
  return /^(Too (big|small)|Invalid|Unrecognized)\b/.test(message) ? 'Valor não aceito.' : message
}

/** `fieldMap`: nome no corpo da requisição -> nome do campo no formulário. */
export function placeErrors(
  failure: ApiFailure,
  fieldMap: Readonly<Record<string, string>>,
): PlacedErrors {
  const fields: FieldErrors = {}
  const rest: string[] = []
  const details =
    typeof failure.details === 'object' && failure.details !== null ? failure.details : {}
  for (const [key, list] of Object.entries(details)) {
    if (!Array.isArray(list) || list.length === 0) continue
    const text = list.map((item) => ptMessage(String(item))).join(' ')
    if (Object.hasOwn(fieldMap, key)) fields[fieldMap[key]] = text
    else rest.push(text)
  }
  if (rest.length > 0) return { fields, message: rest.join(' ') }
  return { fields, message: Object.keys(fields).length > 0 ? null : failure.error }
}
