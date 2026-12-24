'use client'

import * as React from 'react'

import { formatAmountText } from '@/components/fc/lib/amount'

import { maskText, speakMasked } from './mask'
import { usePrivacy } from './privacy-provider'

function maskString(text: string, key: React.Key): React.ReactNode {
  const visual = maskText(text)
  if (visual === text) return text
  return (
    <React.Fragment key={key}>
      <span aria-hidden="true">{visual}</span>
      <span className="sr-only">{speakMasked(text)}</span>
    </React.Fragment>
  )
}

/** Junta textos vizinhos (`{a}% de` vira dois nós) antes de mascarar; elementos passam direto. */
function maskNode(node: React.ReactNode): React.ReactNode {
  const out: React.ReactNode[] = []
  let text = ''
  const flush = () => {
    if (text) out.push(maskString(text, `t${out.length}`))
    text = ''
  }
  for (const child of Array.isArray(node) ? node : [node]) {
    if (typeof child === 'string' || typeof child === 'number') text += child
    else {
      flush()
      out.push(child)
    }
  }
  flush()
  return out.length === 1 ? out[0] : out
}

/**
 * Primitivo único do modo privacidade para texto: oculta valores em reais e percentuais dos
 * textos filhos. Valores isolados usam `Money` (inline) ou `AmountText`.
 */
export function Sensitive({ children }: { children: React.ReactNode }) {
  const { hidden } = usePrivacy()
  return <>{hidden ? maskNode(children) : children}</>
}

/** Valor em reais dentro de uma frase; o payload leva só os centavos. */
export function Money({ cents }: { cents: number }) {
  return <Sensitive>{formatAmountText(cents)}</Sensitive>
}

type SensitiveElementProps = React.HTMLAttributes<HTMLElement> &
  React.SVGAttributes<SVGElement> & { as?: 'div' | 'svg'; preserveAspectRatio?: string }

/** Elemento cujos `title` e `aria-label` (gráficos) obedecem ao modo privacidade. */
export function SensitiveElement({ as = 'div', ...props }: SensitiveElementProps) {
  const { hidden } = usePrivacy()
  const label = props['aria-label']
  return React.createElement(as, {
    ...props,
    ...(hidden && props.title ? { title: speakMasked(props.title) } : {}),
    ...(hidden && label ? { 'aria-label': speakMasked(label) } : {}),
  })
}
