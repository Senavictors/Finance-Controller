'use client'

import { Sensitive } from '@/components/fc/privacy/sensitive'
import * as React from 'react'
import { useRouter } from 'next/navigation'
import { Inbox } from 'lucide-react'

import { CategoryPicker } from '@/components/category-picker/category-picker'
import {
  AmountText,
  Banner,
  Button,
  Chip,
  EmptyState,
  GlassCard,
  RefundTag,
  Sheet,
  dismissToast,
  toast,
} from '@/components/fc'
import { usePrivacy } from '@/components/fc/privacy/privacy-provider'
import { shouldCelebrate } from '@/server/modules/ritual/domain/celebrate'
import { capitalize, dayLabel } from '@/lib/period'
import type { ReviewItem, ReviewReason } from '@/server/modules/review/domain/queue'

import { createDeferredDelete, UNDO_WINDOW_MS } from '../deferred-delete'
import { resolveReviewAction, snoozeReviewAction, type ReviewActionResult } from './actions'

export type InboxCategory = {
  id: string
  name: string
  type: 'INCOME' | 'EXPENSE'
  parentId?: string | null
}

const REASON_LABEL: Record<ReviewReason, string> = {
  SEM_CATEGORIA: 'Sem categoria',
  MATCH_AMBIGUO: 'Pode ser um previsto',
  POSSIVEL_TRANSFERENCIA: 'Pode ser transferência',
  POSSIVEL_DUPLICADO: 'Possível duplicado',
  A_CONFIRMAR: 'A confirmar',
}

const NO_IDS: ReadonlySet<string> = new Set()

/**
 * A ação só é enviada quando a janela de Desfazer acaba (mesmo mecanismo da exclusão adiada);
 * o cartão sai da pilha na hora.
 */
function useDeferredReview() {
  const router = useRouter()
  const [queue] = React.useState(() => {
    const actions = new Map<string, () => Promise<ReviewActionResult>>()
    const toasts = new Map<string, number>()
    const last: string[] = []
    const controller = createDeferredDelete({
      async send(id) {
        const result = await actions.get(id)!()
        if (!result.ok) return { ok: false, error: result.error }
        if (result.warning) toast({ tone: 'warning', message: result.warning })
        return { ok: true }
      },
      onCommit: (id) => {
        const toastId = toasts.get(id)
        if (toastId !== undefined) dismissToast(toastId)
      },
      onSettled: (_id, outcome) => {
        if (!outcome.ok) toast({ tone: 'error', message: outcome.error })
        router.refresh()
      },
    })
    const run = (id: string, message: string, action: () => Promise<ReviewActionResult>) => {
      actions.set(id, action)
      if (!controller.request(id)) return
      last.push(id)
      toasts.set(
        id,
        toast({
          message,
          duration: UNDO_WINDOW_MS,
          action: { label: 'Desfazer', onPress: () => controller.undo(id) },
        }),
      )
    }
    const undoLast = () => {
      for (let id = last.pop(); id; id = last.pop()) {
        if (controller.undo(id)) {
          dismissToast(toasts.get(id)!)
          return
        }
      }
    }
    return { controller, run, undoLast }
  })

  React.useEffect(() => {
    window.addEventListener('pagehide', queue.controller.flush)
    return () => {
      window.removeEventListener('pagehide', queue.controller.flush)
      queue.controller.flush()
    }
  }, [queue])

  const hidden = React.useSyncExternalStore(
    queue.controller.subscribe,
    queue.controller.hidden,
    () => NO_IDS,
  )
  return { hidden, run: queue.run, undoLast: queue.undoLast }
}

/** Aviso discreto ao zerar a fila nesta sessão; abrir já vazia não celebra. */
function useInboxZeroCelebration(count: number) {
  const { celebrations } = usePrivacy()
  const previous = React.useRef(count)
  React.useEffect(() => {
    if (celebrations && shouldCelebrate('INBOX_ZERO', previous.current, count)) {
      toast({ tone: 'success', message: 'Inbox zerada' })
    }
    previous.current = count
  }, [count, celebrations])
}

export function InboxStack({
  items,
  categories,
}: {
  items: ReviewItem[]
  categories: readonly InboxCategory[]
}) {
  const { hidden, run, undoLast } = useDeferredReview()
  const [picking, setPicking] = React.useState(false)
  const [always, setAlways] = React.useState(false)

  const pending = items.filter((item) => !hidden.has(item.id))
  useInboxZeroCelebration(pending.length)
  const item = pending[0]
  const suggestion = item?.suggestions[0]
  // Sem categoria obrigatória (ex.: ajuste), aceitar é só confirmar.
  const canAccept = Boolean(item && (suggestion || !item.reasons.includes('SEM_CATEGORIA')))

  const accept = () => {
    if (!item || !canAccept) return
    run(item.id, 'Confirmado', () => resolveReviewAction({ id: item.id, acceptSuggestion: true }))
  }
  const choose = (categoryId: string) => {
    if (!item) return
    setPicking(false)
    run(item.id, 'Categoria definida', () =>
      resolveReviewAction({ id: item.id, categoryId, alwaysForMerchant: always }),
    )
  }
  const snooze = () => {
    if (!item) return
    run(item.id, 'Adiado para amanhã', () => snoozeReviewAction({ id: item.id }))
  }
  const openPicker = () => {
    setAlways(false)
    setPicking(true)
  }

  const onKey = React.useEffectEvent((event: KeyboardEvent) => {
    if (picking || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return
    if ((event.target as HTMLElement).closest('input, textarea, select')) return
    const key = event.key.toLowerCase()
    if (key === 'x') accept()
    else if (key === 'e' && item) openPicker()
    else if (key === 'z') undoLast()
  })
  React.useEffect(() => {
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!item) {
    return <EmptyState icon={<Inbox />} title="Inbox zero" description="Nada esperando revisão." />
  }

  const options = categories.filter(
    (c) => c.type === (item.kind === 'INCOME' ? 'INCOME' : 'EXPENSE'),
  )
  const canCategorize = item.kind !== 'TRANSFER' && item.kind !== 'CARD_PAYMENT'

  return (
    <div className="flex flex-col gap-3">
      <p className="fc-text-sub text-fc-text-2" aria-live="polite">
        {pending.length} para revisar
      </p>

      <div role="list">
        <GlassCard role="listitem" variant="strong" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <div className="min-w-44 flex-1">
              <h2 className="fc-text-h2 text-fc-text wrap-break-word">
                <Sensitive>{item.description}</Sensitive>
              </h2>
              <p className="fc-text-sub text-fc-text-2">
                {capitalize(dayLabel(item.date))} · {item.accountName}
              </p>
            </div>
            <AmountText cents={item.amount} tone={item.role ? 'info' : 'auto'} showSign />
          </div>
          {item.rawDescription && item.rawDescription !== item.description ? (
            <p className="fc-text-sub text-fc-text-3 line-clamp-2">
              <Sensitive>{item.rawDescription}</Sensitive>
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            {item.role ? (
              <RefundTag label={item.role === 'reembolso' ? 'Reembolso' : 'Estorno'} />
            ) : null}
            {item.reasons.map((reason) => (
              <Chip key={reason} tone="pend">
                {REASON_LABEL[reason]}
              </Chip>
            ))}
          </div>

          {item.plannedMatches[0] ? (
            <Banner tone="info" title={`Parece o previsto ${item.plannedMatches[0].description}`}>
              Peça ao Claude para casar os dois.
            </Banner>
          ) : null}
          {item.reasons.includes('POSSIVEL_TRANSFERENCIA') ? (
            <Banner tone="info" title="Parece dinheiro entre contas próprias">
              Peça ao Claude para conciliar.
            </Banner>
          ) : null}

          {suggestion ? (
            <div>
              <p className="fc-text-label text-fc-text">{suggestion.categoryName}</p>
              <p className="fc-text-sub text-fc-text-2">{suggestion.explanation}</p>
            </div>
          ) : item.categoryName ? (
            <p className="fc-text-label text-fc-text">{item.categoryName}</p>
          ) : null}

          <div className="flex flex-col gap-2">
            {canAccept ? (
              <Button size="lg" onClick={accept}>
                {suggestion ? 'Aceitar sugestão' : 'Confirmar'}
              </Button>
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              {canCategorize ? (
                <Button variant="glass" onClick={openPicker}>
                  Escolher categoria
                </Button>
              ) : null}
              <Button variant="ghost" onClick={snooze}>
                Adiar
              </Button>
            </div>
          </div>
        </GlassCard>
      </div>

      <Sheet
        open={picking}
        onOpenChange={setPicking}
        title="Escolher categoria"
        snap="tall"
        avoidKeyboard
      >
        <div className="flex flex-col gap-4">
          <label className="fc-text-body text-fc-text min-h-fc-touch flex items-center gap-3">
            <input
              type="checkbox"
              checked={always}
              onChange={(event) => setAlways(event.target.checked)}
              className="accent-fc-iris size-5"
            />
            Sempre usar neste estabelecimento
          </label>
          <CategoryPicker
            layout="chips"
            categories={options}
            selectedId={suggestion?.categoryId ?? item.categoryId}
            onPick={(categoryId) => categoryId && choose(categoryId)}
          />
        </div>
      </Sheet>
    </div>
  )
}
