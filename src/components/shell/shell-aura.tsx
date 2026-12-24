'use client'

import { usePathname } from 'next/navigation'

import { Aura } from '@/components/fc'

import { activeTabKey } from './nav-items'

const STATES = ['calm', 'tense', 'hot'] as const

/**
 * Aura suave no topo, só em `/hoje`. As três camadas ficam montadas; a visível é escolhida em
 * `shell.css` pelo `data-aura-state` que o Hero renderiza (já vale no HTML do servidor).
 */
export function ShellAura() {
  const pathname = usePathname()
  if (activeTabKey(pathname) !== 'hoje') return null

  return (
    <div data-slot="shell-aura" aria-hidden="true" className="fc-shell-aura">
      {STATES.map((state) => (
        <Aura key={state} state={state} />
      ))}
    </div>
  )
}
