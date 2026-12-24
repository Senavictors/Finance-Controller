import * as React from 'react'

import { createDirtyTracker, FORM_CONTROLS } from './dirty-form'

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

const controlsOf = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<Control>(FORM_CONTROLS)).filter(
    (control) => !control.closest('[data-dirty-ignore]'),
  )

/**
 * Observa os controles dentro do sheet. `ref` vai no popup; `isDirty()` é lido na hora de
 * fechar. `data-dirty` (diferente de "false") em qualquer filho também conta.
 */
export function useFormDirty(open: boolean) {
  const [tracker] = React.useState(createDirtyTracker)
  const root = React.useRef<HTMLDivElement | null>(null)

  const ref = React.useCallback(
    (node: HTMLDivElement | null) => {
      root.current = node
      if (!node) return
      const scan = () => tracker.scan(controlsOf(node))
      tracker.reset()
      scan()
      // Formulários que carregam depois da abertura entram quando aparecem.
      const observer = new MutationObserver(scan)
      observer.observe(node, { childList: true, subtree: true })
      node.addEventListener('focusin', scan)
      return () => {
        observer.disconnect()
        node.removeEventListener('focusin', scan)
        root.current = null
      }
    },
    [tracker],
  )

  // Reaberto antes de desmontar: o que está na tela passa a ser o valor inicial.
  const wasOpen = React.useRef(open)
  React.useEffect(() => {
    if (open && !wasOpen.current && root.current) {
      tracker.reset()
      tracker.scan(controlsOf(root.current))
    }
    wasOpen.current = open
  }, [open, tracker])

  const isDirty = React.useCallback(() => {
    const node = root.current
    if (!node) return false
    if (node.querySelector('[data-dirty]:not([data-dirty="false"])')) return true
    return tracker.isDirty(controlsOf(node))
  }, [tracker])

  return { ref, isDirty }
}
