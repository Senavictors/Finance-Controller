'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'

import { dismissToast, toast } from '@/components/fc'

import { createDeferredDelete, UNDO_WINDOW_MS } from './deferred-delete'
import { deleteTxn } from './txn-api'

const NO_IDS: ReadonlySet<string> = new Set()

/**
 * Liga a exclusão adiada à tela: toast com "Desfazer", envio ao sair (`pagehide` ou
 * desmontagem) e `router.refresh()` para a lista e os totais do mês.
 */
export function useDeferredDelete() {
  const router = useRouter()
  const [{ controller, toastIds, subjects }] = React.useState(() => {
    const toastIds = new Map<string, number>()
    // "Exclusão do lançamento X de dd/mm/aaaa": a recusa pode aparecer já em outra tela.
    const subjects = new Map<string, string>()
    const controller = createDeferredDelete({
      send: (id) => deleteTxn(id, subjects.get(id)),
      onCommit: (id) => {
        const toastId = toastIds.get(id)
        if (toastId !== undefined) dismissToast(toastId)
        toastIds.delete(id)
      },
      onSettled: (id, outcome) => {
        if (!outcome.ok) {
          const subject = subjects.get(id)
          const prefix = subject ? `${subject} não concluída.` : 'Não foi possível excluir.'
          toast({ tone: 'error', message: `${prefix} ${outcome.error}` })
        }
        router.refresh()
      },
    })
    return { controller, toastIds, subjects }
  })

  React.useEffect(() => {
    window.addEventListener('pagehide', controller.flush)
    return () => {
      window.removeEventListener('pagehide', controller.flush)
      controller.flush()
    }
  }, [controller])

  const hidden = React.useSyncExternalStore(controller.subscribe, controller.hidden, () => NO_IDS)

  const remove = React.useCallback(
    (id: string, subject?: string) => {
      if (subject) subjects.set(id, subject)
      if (!controller.request(id)) return
      toastIds.set(
        id,
        toast({
          message: 'Lançamento excluído',
          duration: UNDO_WINDOW_MS,
          action: {
            label: 'Desfazer',
            onPress: () => {
              toastIds.delete(id)
              controller.undo(id)
            },
          },
        }),
      )
    },
    [controller, toastIds, subjects],
  )

  return { hidden, remove }
}
