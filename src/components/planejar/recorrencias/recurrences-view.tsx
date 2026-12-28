'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'

import { callApi, type ApiResult } from '@/app/(app)/mais/contas/api-client'
import { Button, EmptyState, toast } from '@/components/fc'
import { ScreenHeader } from '@/components/shell'
import type { PlanView } from '@/server/modules/budget'
import type {
  DismissedSuggestion,
  RecurrenceHealthResult,
  RecurrenceOverviewResult,
  SuggestionView,
  SuggestRecurrencesResult,
} from '@/server/modules/recurring'

import { RecurringSheet } from '../recurring-sheet'
import { formFromSuggestion } from './prefill'
import { RecurrenceList } from './recurrence-list'
import { SuggestionsSection } from './suggestions-section'
import { SummaryCard } from './summary-card'
import { WeightSection } from './weight-section'

const DISMISSAL_URL = '/api/recurring/suggestions/dismissal'

export interface RecurrencesViewProps {
  /** Cada leitura é `null` quando falhou. */
  overview: RecurrenceOverviewResult | null
  health: RecurrenceHealthResult | null
  suggestions: SuggestRecurrencesResult | null
  dismissed: DismissedSuggestion[] | null
  /** Contas e categorias do formulário (as mesmas do Planejar). */
  plan: PlanView | null
}

/** Planejar > Recorrências (FC2-EX-24). Os números chegam prontos dos casos de uso. */
export function RecurrencesView({
  overview,
  health,
  suggestions,
  dismissed,
  plan,
}: RecurrencesViewProps) {
  const router = useRouter()
  const [creating, setCreating] = useState<SuggestionView | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  /** Toast com Desfazer e recarga dos dados. */
  function done(message: string, undo?: () => Promise<ApiResult>) {
    toast({
      message,
      tone: 'success',
      action: undo && {
        label: 'Desfazer',
        onPress: () => {
          void undo().then((result) => {
            if (!result.ok) setError(result.error)
            router.refresh()
          })
        },
      },
    })
    router.refresh()
  }

  async function changeDismissal(chave: string, method: 'POST' | 'DELETE') {
    setBusyKey(chave)
    setError(null)
    const result = await callApi(method, DISMISSAL_URL, { chave })
    setBusyKey(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    const opposite = method === 'POST' ? 'DELETE' : 'POST'
    done(method === 'POST' ? 'Sugestão dispensada.' : 'Sugestão de volta.', () =>
      callApi(opposite, DISMISSAL_URL, { chave }),
    )
  }

  async function createRecurring(body: Record<string, unknown>) {
    const result = await callApi('POST', '/api/recurring', body)
    if (!result.ok) return result.error
    const id = (result.data.series as { id?: string } | undefined)?.id
    done('Recorrência criada.', id ? () => callApi('DELETE', `/api/recurring/${id}`) : undefined)
    return null
  }

  return (
    <>
      <ScreenHeader title="Recorrências" />
      <div className="flex min-w-0 flex-col gap-6">
        <Button asChild variant="ghost" className="-mt-2 self-start px-2">
          <Link href="/planejar">
            <ChevronLeft aria-hidden="true" className="size-4" />
            Voltar ao Planejar
          </Link>
        </Button>

        {overview ? (
          <SummaryCard overview={overview} />
        ) : (
          <EmptyState
            title="Não foi possível carregar o resumo"
            description="Tente de novo."
            action={<Button onClick={() => router.refresh()}>Tentar de novo</Button>}
          />
        )}

        <SuggestionsSection
          result={suggestions}
          dismissed={dismissed}
          busyKey={busyKey}
          error={error}
          canCreate={plan !== null}
          onCreate={setCreating}
          onDismiss={(item) => void changeDismissal(item.chave, 'POST')}
          onUndo={(chave) => void changeDismissal(chave, 'DELETE')}
        />

        {overview ? (
          <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
            <RecurrenceList overview={overview} health={health} />
            <WeightSection overview={overview} />
          </div>
        ) : null}
      </div>

      {plan ? (
        <RecurringSheet
          open={creating !== null}
          onOpenChange={(open) => {
            if (!open) setCreating(null)
          }}
          plan={plan}
          initial={
            creating ? { key: creating.chave, form: formFromSuggestion(creating, plan) } : undefined
          }
          onSave={createRecurring}
          // Só criação nesta tela: a edição continua no Planejar.
          onUpdate={async () => null}
        />
      ) : null}
    </>
  )
}
