import * as React from 'react'

const QUERY = '(prefers-reduced-motion: reduce)'

/** Leitura pontual, para código fora do React (rAF, handlers). No servidor: `false`. */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.(QUERY).matches)
}

export function subscribeReducedMotion(onChange: () => void): () => void {
  const media = window.matchMedia(QUERY)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

/** Preferência do sistema, reagindo a mudanças. */
export function useReducedMotion(): boolean {
  return React.useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion, () => false)
}
