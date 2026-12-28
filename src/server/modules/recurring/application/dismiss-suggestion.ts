/** Dispensar, desfazer e listar dispensas. Só hashes e datas são gravados. */
import { matchDismissals } from '../domain/detect-recurrences'
import { RecurringError } from '../domain/errors'
import { resolveDay, type Dismissal, type RecurrenceInsightDeps } from './insight-ports'
import { detectForUser, type SuggestionView } from './suggest-recurrences'

export const MAX_DISMISSALS = 500

export interface DismissedSuggestion {
  chave: string
  dismissedAt: string
  /** A sugestão como está hoje; `null` se o padrão não aparece mais. */
  sugestao: SuggestionView | null
}

const oldestFirst = (a: Dismissal, b: Dismissal) => a.dismissedAt.localeCompare(b.dismissedAt)

export async function dismissSuggestion(
  userId: string,
  input: { chave: string },
  deps: RecurrenceInsightDeps,
  opts: { today?: string } = {},
): Promise<{ chave: string; dismissedAt: string }> {
  const [items, { detected }] = await Promise.all([
    deps.dismissals.list(userId),
    detectForUser(userId, deps, resolveDay(deps, opts.today)),
  ])
  const suggestion = detected.find((s) => s.chave === input.chave)
  const claims = matchDismissals(detected, items)
  // Repetir devolve a mesma dispensa, pela sugestão ou pela chave gravada.
  const existing = suggestion
    ? items.find((d) => claims.get(d.chave) === suggestion)
    : items.find((d) => d.chave === input.chave)
  if (existing) return { chave: existing.chave, dismissedAt: existing.dismissedAt }
  if (!suggestion) {
    throw new RecurringError('RECURRING_SUGGESTION_NOT_FOUND', 'Sugestão não encontrada.')
  }

  // Chave já usada por uma dispensa que hoje cobre outra sugestão: não sobrescreve.
  let chave = suggestion.chave
  for (let n = 2; items.some((d) => d.chave === chave); n += 1) chave = `${suggestion.chave}-${n}`

  const stored = await deps.dismissals.add(userId, {
    chave,
    chaves: suggestion.chaves,
    dismissedAt: deps.clock().toISOString(),
  })
  const excess = items.length + 1 - MAX_DISMISSALS
  for (const old of [...items].sort(oldestFirst).slice(0, Math.max(0, excess))) {
    await deps.dismissals.remove(userId, old.chave)
  }
  return { chave: stored.chave, dismissedAt: stored.dismissedAt }
}

export async function undoDismissal(
  userId: string,
  input: { chave: string },
  deps: RecurrenceInsightDeps,
): Promise<{ removed: boolean }> {
  return { removed: await deps.dismissals.remove(userId, input.chave) }
}

/** Mais recentes primeiro, cada uma com a sugestão que ela esconde hoje. */
export function buildDismissed(
  items: readonly Dismissal[],
  detected: readonly SuggestionView[],
): DismissedSuggestion[] {
  const claims = matchDismissals(detected, items)
  return [...items]
    .sort((a, b) => oldestFirst(b, a))
    .map(({ chave, dismissedAt }) => ({
      chave,
      dismissedAt,
      sugestao: claims.get(chave) ?? null,
    }))
}

export async function listDismissedSuggestions(
  userId: string,
  deps: RecurrenceInsightDeps,
  opts: { today?: string } = {},
): Promise<DismissedSuggestion[]> {
  const items = await deps.dismissals.list(userId)
  if (items.length === 0) return []
  const { detected } = await detectForUser(userId, deps, resolveDay(deps, opts.today))
  return buildDismissed(items, detected)
}
