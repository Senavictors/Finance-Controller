/** Rotas das análises de recorrência (FC2-EX-24): sessão, Zod, caso de uso e JSON. */
import { NextResponse } from 'next/server'

import { dismissSuggestion, undoDismissal } from '../application/dismiss-suggestion'
import type { RecurrenceInsightDeps } from '../application/insight-ports'
import { recurrenceHealth } from '../application/recurrence-health'
import { recurrenceOverview } from '../application/recurrence-overview'
import { suggestRecurrences } from '../application/suggest-recurrences'
import { RecurringError } from '../domain/errors'
import { readJsonBody, recurringRoute } from './route'
import { suggestionKeySchema } from './schemas'

export function recurrenceInsightRoutes(deps: () => RecurrenceInsightDeps) {
  return {
    insights: () =>
      recurringRoute(async ({ userId }) => {
        const [overview, health, suggestions] = await Promise.all([
          recurrenceOverview(userId, deps()),
          recurrenceHealth(userId, deps()),
          suggestRecurrences(userId, deps()),
        ])
        return NextResponse.json(
          { overview, health, suggestions },
          { headers: { 'Cache-Control': 'no-store' } },
        )
      }),

    dismiss: (request: Request) =>
      recurringRoute(async ({ userId }) => {
        const input = suggestionKeySchema.parse(await readJsonBody(request))
        return NextResponse.json(await dismissSuggestion(userId, input, deps()))
      }),

    undoDismiss: (request: Request) =>
      recurringRoute(async ({ userId }) => {
        const input = suggestionKeySchema.parse(await readJsonBody(request))
        const result = await undoDismissal(userId, input, deps())
        if (!result.removed) {
          throw new RecurringError(
            'RECURRING_SUGGESTION_NOT_FOUND',
            'Sugestão dispensada não encontrada.',
          )
        }
        return NextResponse.json(result)
      }),
  }
}
