import type { DateStr, DueItem, SqueezeResult } from './available.types'

/** Ordem estável de itens: data, rótulo e id. */
export function byDueDate(a: DueItem, b: DueItem): number {
  return a.date.localeCompare(b.date) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id)
}

/**
 * Modo Aperto (spec §5.1): o que vence antes da próxima renda contra o que existe agora, contando
 * o cheque especial. Sem renda pendente não há Aperto (`null`).
 *
 * `dataRenda = max(hoje, renda)`: com a renda vencida e ainda pendente, só os atrasados contam.
 * O vencimento no próprio dia da renda fica de fora (`<`, não `<=`); INFLOW nunca entra.
 */
export function computeSqueeze(input: {
  today: DateStr
  nextIncomeDate: DateStr | null
  balanceCents: number
  overdraftCents: number
  items: readonly DueItem[]
}): SqueezeResult | null {
  const { today, nextIncomeDate, balanceCents, overdraftCents } = input
  if (nextIncomeDate === null) return null

  const limitDate = nextIncomeDate > today ? nextIncomeDate : today
  const dueBefore = input.items
    .filter((item) => item.kind === 'OUTFLOW' && item.date < limitDate)
    .sort(byDueDate)
  const dueBeforeCents = dueBefore.reduce((sum, item) => sum + item.amountCents, 0)
  const availableNowCents = balanceCents + overdraftCents

  return {
    incomeDate: nextIncomeDate,
    dueBeforeCents,
    availableNowCents,
    shortfallCents:
      Math.max(0, dueBeforeCents - Math.max(0, availableNowCents)) +
      Math.max(0, -availableNowCents),
    dueBefore,
  }
}
