'use client'

import * as React from 'react'

/** Encolhimento da área visível (px) a partir do qual consideramos o teclado aberto. */
const KEYBOARD_THRESHOLD_PX = 150

/**
 * Altura visível (px) abaixo da qual um rodapé fixo esconderia o campo digitado (iPhone deitado
 * com o teclado aberto): o rodapé passa a rolar com o conteúdo.
 */
export const COMPACT_VIEWPORT_PX = 280

export type ViewportLike = { height: number; offsetTop: number; scale: number }

/**
 * Quanto o teclado virtual cobre por baixo de um elemento `fixed` e a altura que sobra, como
 * `"inset altura"`; vazio sem teclado. Com zoom de pinça o `visualViewport` também encolhe,
 * por isso é ignorado.
 */
export function keyboardInset(layoutHeight: number, viewport: ViewportLike): string {
  if (viewport.scale > 1.01) return ''
  if (layoutHeight - viewport.height <= KEYBOARD_THRESHOLD_PX) return ''
  const inset = Math.max(0, layoutHeight - viewport.height - viewport.offsetTop)
  return `${Math.round(inset)} ${Math.round(viewport.height)}`
}

function getSnapshot(): string {
  const viewport = window.visualViewport
  return viewport ? keyboardInset(document.documentElement.clientHeight, viewport) : ''
}

/** No iPhone o teclado não encolhe o layout: só o `visualViewport` sabe dele. */
export function useKeyboardInset(enabled: boolean): { inset: number; height: number } | null {
  const subscribe = React.useCallback(
    (onChange: () => void) => {
      const viewport = enabled ? window.visualViewport : null
      if (!viewport) return () => {}
      viewport.addEventListener('resize', onChange)
      viewport.addEventListener('scroll', onChange)
      return () => {
        viewport.removeEventListener('resize', onChange)
        viewport.removeEventListener('scroll', onChange)
      }
    },
    [enabled],
  )
  const snapshot = React.useSyncExternalStore(
    subscribe,
    () => (enabled ? getSnapshot() : ''),
    () => '',
  )
  if (!snapshot) return null
  const [inset, height] = snapshot.split(' ').map(Number)
  return { inset, height }
}
