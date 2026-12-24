'use client'

import * as React from 'react'
import { usePathname } from 'next/navigation'

import { tabDirection, tabIndex } from './tab-direction'

/** Última aba mostrada; o `template.tsx` remonta a cada troca, então vive no módulo. */
let lastIndex: number | null = null

/** Entrada direcional do conteúdo da aba. Sem saída: a navegação nunca espera. */
export function TabTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const ref = React.useRef<HTMLDivElement>(null)

  React.useLayoutEffect(() => {
    const index = tabIndex(pathname)
    const direction = tabDirection(lastIndex, index)
    lastIndex = index
    if (direction) ref.current?.setAttribute('data-enter', direction)
  }, [pathname])

  return (
    <div
      ref={ref}
      data-slot="tab-transition"
      className="fc-tab-transition"
      // Sem o atributo depois de entrar: nenhum `transform` sobra no conteúdo.
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.removeAttribute('data-enter')
      }}
    >
      {children}
    </div>
  )
}
