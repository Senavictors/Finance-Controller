/** Avaliação pura de condições. Texto sem acento e sem diferenciar maiúsculas. */
import { MAX_REGEX_INPUT, regexProblem } from './regex-safety'
import type { Condition, RuleInput } from './types'

export function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export function matches(condition: Condition, input: RuleInput): boolean {
  if ('all' in condition) return condition.all.every((item) => matches(item, input))
  if ('any' in condition) return condition.any.some((item) => matches(item, input))
  if ('not' in condition) return !matches(condition.not, input)

  if (condition.field === 'amountCents') {
    const amount = Math.abs(input.amountCents)
    if (Array.isArray(condition.value)) {
      return amount >= condition.value[0] && amount <= condition.value[1]
    }
    if (condition.op === 'gte') return amount >= condition.value
    if (condition.op === 'lte') return amount <= condition.value
    return amount === condition.value
  }

  const raw = input[condition.field]
  // Id de conta é comparado como está; o resto é texto.
  const normalize = condition.field === 'accountId' ? (value: string) => value : fold
  const actual = normalize(raw)
  if (Array.isArray(condition.value)) {
    return condition.value.some((value) => normalize(value) === actual)
  }
  if (condition.op === 'regex') {
    if (actual.length > MAX_REGEX_INPUT || regexProblem(condition.value)) return false
    const pattern = condition.value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    return new RegExp(pattern, 'i').test(actual)
  }
  const wanted = normalize(condition.value)
  if (condition.op === 'contains') return actual.includes(wanted)
  if (condition.op === 'startsWith') return actual.startsWith(wanted)
  if (condition.op === 'endsWith') return actual.endsWith(wanted)
  return actual === wanted
}
