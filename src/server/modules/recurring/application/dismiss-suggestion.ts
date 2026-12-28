/** Dispensar, desfazer e listar dispensas. Só chaves e datas são gravadas. */
import { RecurringError } from '../domain/errors'
import { resolveDay, type RecurrenceInsightDeps } from './insight-ports'
import { detectForUser, type SuggestionView } from './suggest-recurrences'

export const MAX_DISMISSALS = 500

export interface DismissedSuggestion {
  chave: string
  dismissedAt: string
  /** A sugestão como está hoje; `null` se o padrão não aparece mais. */
  sugestao: SuggestionView | null
}

export async function dismissSuggestion(
  userId: string,
  input: { chave: string },
  deps: RecurrenceInsightDeps,
  opts: { today?: string } = {},
): Promise<{ chave: string; dismissedAt: string }> {
  const items = await deps.dismissals.list(userId)
  const existing = items.find((d) => d.chave === input.chave)
  if (existing) return { chave: existing.chave, dismissedAt: existing.dismissedAt }

  const { detected } = await detectForUser(userId, deps, resolveDay(deps, opts.today))
  const suggestion = detected.find((s) => s.chave === input.chave)
  if (!suggestion) {
    throw new RecurringError('RECURRING_SUGGESTION_NOT_FOUND', 'Sugestão não encontrada.')
  }
  const dismissedAt = deps.clock().toISOString()
  await deps.dismissals.save(
    userId,
    [...items, { chave: suggestion.chave, chaves: suggestion.chaves, dismissedAt }].slice(
      -MAX_DISMISSALS,
    ),
  )
  return { chave: suggestion.chave, dismissedAt }
}

export async function undoDismissal(
  userId: string,
  input: { chave: string },
  deps: RecurrenceInsightDeps,
): Promise<{ removed: boolean }> {
  const items = await deps.dismissals.list(userId)
  const kept = items.filter((d) => d.chave !== input.chave)
  if (kept.length === items.length) return { removed: false }
  await deps.dismissals.save(userId, kept)
  return { removed: true }
}

export async function listDismissedSuggestions(
  userId: string,
  deps: RecurrenceInsightDeps,
  opts: { today?: string } = {},
): Promise<DismissedSuggestion[]> {
  const items = await deps.dismissals.list(userId)
  if (items.length === 0) return []
  const { detected } = await detectForUser(userId, deps, resolveDay(deps, opts.today))
  return [...items]
    .sort((a, b) => b.dismissedAt.localeCompare(a.dismissedAt))
    .map(({ chave, chaves, dismissedAt }) => ({
      chave,
      dismissedAt,
      sugestao: detected.find((s) => chaves.includes(s.chave)) ?? null,
    }))
}
