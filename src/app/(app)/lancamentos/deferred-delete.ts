/**
 * Exclusão adiada (o schema não tem soft delete): a linha some na hora, e o `DELETE` só é
 * enviado quando a janela de Desfazer acaba, ou já, se o dono sair da tela (`flush`).
 *
 * Por id: pendente (dá para desfazer) -> enviando/excluído (continua escondido). Falha no
 * envio reexibe a linha.
 */

export const UNDO_WINDOW_MS = 10_000

export type DeleteOutcome = { ok: true } | { ok: false; error: string }

export interface DeferredDeleteOptions {
  send: (id: string) => Promise<DeleteOutcome>
  /** A janela fechou e o envio vai começar: hora de tirar o "Desfazer" da tela. */
  onCommit?: (id: string) => void
  onSettled: (id: string, outcome: DeleteOutcome) => void
  delayMs?: number
}

export interface DeferredDelete {
  /** Esconde a linha e agenda o envio. `false` se o id já está na fila ou excluído. */
  request: (id: string) => boolean
  /** Cancela o envio e reexibe a linha. `false` se já não dá tempo. */
  undo: (id: string) => boolean
  /** Envia agora tudo que ainda está pendente. */
  flush: () => void
  /** Ids escondidos (referência estável até mudar: serve a `useSyncExternalStore`). */
  hidden: () => ReadonlySet<string>
  subscribe: (listener: () => void) => () => void
}

export function createDeferredDelete({
  send,
  onCommit,
  onSettled,
  delayMs = UNDO_WINDOW_MS,
}: DeferredDeleteOptions): DeferredDelete {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const listeners = new Set<() => void>()
  let hidden: ReadonlySet<string> = new Set()

  const setHidden = (id: string, value: boolean) => {
    const next = new Set(hidden)
    if (value) next.add(id)
    else next.delete(id)
    hidden = next
    listeners.forEach((listener) => listener())
  }

  const commit = (id: string) => {
    const timer = timers.get(id)
    if (timer === undefined) return
    clearTimeout(timer)
    timers.delete(id)
    onCommit?.(id)
    void send(id)
      .catch((): DeleteOutcome => ({ ok: false, error: 'Tente novamente.' }))
      .then((outcome) => {
        if (!outcome.ok) setHidden(id, false)
        onSettled(id, outcome)
      })
  }

  return {
    request(id) {
      if (hidden.has(id)) return false
      timers.set(
        id,
        setTimeout(() => commit(id), delayMs),
      )
      setHidden(id, true)
      return true
    },
    undo(id) {
      const timer = timers.get(id)
      if (timer === undefined) return false
      clearTimeout(timer)
      timers.delete(id)
      setHidden(id, false)
      return true
    },
    flush() {
      for (const id of [...timers.keys()]) commit(id)
    },
    hidden: () => hidden,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
