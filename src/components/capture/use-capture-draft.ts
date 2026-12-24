'use client'

import * as React from 'react'

import { todayInBusinessZone } from '@/lib/period'

import type { CapturePreview } from '@/server/modules/capture/domain/preview'
import type { MerchantMemoryList } from '@/server/modules/merchants/application/list-merchant-memory'

import { fetchCaptureContext, fetchMerchantMemory, previewCaptureDraft } from './capture-api'
import {
  captureReducer,
  deriveView,
  initialState,
  type CaptureContext,
  type PreviewBody,
} from './capture-state'

/* ---------- Contexto e memória, em cache no módulo ---------- */

type CaptureData = {
  context: CaptureContext | null
  memory: MerchantMemoryList | null
  error: string | null
}

const EMPTY: CaptureData = { context: null, memory: null, error: null }
let data: CaptureData = EMPTY
let inFlight: Promise<void> | null = null
const listeners = new Set<() => void>()

function publish(next: CaptureData) {
  data = next
  listeners.forEach((listener) => listener())
}

/** Busca em paralelo; o cache anterior continua visível enquanto revalida. */
export function loadCaptureData(): Promise<void> {
  if (inFlight) return inFlight
  publish({ ...data, error: null })
  inFlight = Promise.all([fetchCaptureContext(), fetchMerchantMemory()])
    .then(([context, memory]) => {
      publish({
        context: context.ok ? context.data : data.context,
        memory: memory.ok ? memory.data : data.memory,
        error: !context.ok ? context.error : !memory.ok ? memory.error : null,
      })
    })
    .finally(() => {
      inFlight = null
    })
  return inFlight
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Mesmo contexto com o dia de negócio atual (mantém a identidade quando já está certo). */
export function withToday(context: CaptureContext, today: string): CaptureContext {
  return context.today === today ? context : { ...context, today }
}

/* ---------- Rascunho ---------- */

export function useCaptureDraft() {
  const [state, dispatch] = React.useReducer(captureReducer, initialState)
  const {
    context: cached,
    memory,
    error,
  } = React.useSyncExternalStore(
    subscribe,
    () => data,
    () => EMPTY,
  )
  // O contexto fica em cache entre aberturas: se o app virou o dia aberto, o "hoje" do cache
  // é a véspera. A data de negócio é recalculada a cada interpretação (state muda a cada tecla).
  const context = React.useMemo(
    () => (cached ? withToday(cached, todayInBusinessZone()) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `state` força o recálculo do dia
    [cached, state],
  )
  const view = React.useMemo(
    () => (context ? deriveView(state, context, memory?.merchants ?? []) : null),
    [state, context, memory],
  )
  return { state, dispatch, view, context, memory, error }
}

/* ---------- Pré-visualização da fatura ---------- */

const PREVIEW_DEBOUNCE_MS = 150

/**
 * Só refaz quando valor, conta, data ou parcelas mudam. A resposta carrega a chave do pedido,
 * então uma resposta fora de ordem nunca é exibida.
 */
export function useStatementPreview(body: PreviewBody | null): CapturePreview | null {
  const key = body ? JSON.stringify(body) : null
  const [result, setResult] = React.useState<{ key: string; preview: CapturePreview } | null>(null)

  React.useEffect(() => {
    if (!key) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      const response = await previewCaptureDraft(JSON.parse(key) as PreviewBody, controller.signal)
      if (!controller.signal.aborted && response.ok) setResult({ key, preview: response.data })
    }, PREVIEW_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [key])

  return result && result.key === key ? result.preview : null
}
