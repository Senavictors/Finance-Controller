'use client'

import * as React from 'react'

import { cn } from '@/lib/utils'
import { HIDDEN_LABEL, HIDDEN_MONEY } from '@/components/fc/privacy/mask'
import { usePrivacy } from '@/components/fc/privacy/privacy-provider'
import { describeAmount, formatAmountText, toneForCents } from '@/components/fc/lib/amount'
import { estimateAmountEm } from '@/components/fc/lib/amount-fit'
import { prefersReducedMotion } from '@/components/fc/motion/use-reduced-motion'

/** `info`: estorno e reembolso, que não são renda nem gasto. */
export type AmountTone = 'auto' | 'in' | 'out' | 'pend' | 'debt' | 'info' | 'neutral'
export type AmountSize = 'amount' | 'hero'

export type AmountTextProps = {
  /** Valor em centavos (Int, ADR-002). */
  cents: number
  /** `auto`: positivo = entrada, negativo = saída, zero = texto secundário. */
  tone?: AmountTone
  size?: AmountSize
  /** Mostra `+` em valores positivos (o `-` dos negativos sempre aparece). */
  showSign?: boolean
  /** Modo privacidade: nenhum dígito no DOM. */
  hidden?: boolean
  /** Conta de 0 até o valor em `--fc-dur-count`; instantâneo sob reduced-motion. */
  animate?: boolean
  className?: string
}

const TONE_CLASS = {
  in: 'text-fc-in',
  out: 'text-fc-out',
  pend: 'text-fc-pend',
  debt: 'text-fc-debt',
  info: 'text-fc-info',
  neutral: 'text-fc-text',
  zero: 'text-fc-text-2',
} as const

const SIZE_CLASS: Record<AmountSize, string> = {
  amount: 'fc-text-amount',
  hero: 'fc-text-hero',
}

function resolveToneClass(tone: AmountTone, cents: number): string {
  if (tone === 'auto') {
    const auto = toneForCents(cents)
    return auto === 'neutral' ? TONE_CLASS.zero : TONE_CLASS[auto]
  }
  return TONE_CLASS[tone]
}

/** Lê `--fc-dur-count` (ex.: "900ms"); sob reduced-motion o token vale 1ms. */
function readCountDurationMs(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--fc-dur-count').trim()
  const value = Number.parseFloat(raw)
  if (!Number.isFinite(value)) return 0
  return raw.endsWith('ms') ? value : value * 1000
}

/**
 * Único jeito de renderizar dinheiro. Fonte numérica do token (`--fc-font-num`),
 * `tabular-nums`, formato pt-BR/BRL via `formatCurrency`. Leitores de tela recebem
 * o valor completo por extenso numérico; o texto visual fica `aria-hidden`.
 * `size="hero"` se ajusta à largura do contêiner e nunca é cortado (`lib/amount-fit.ts`).
 */
export function AmountText({
  cents,
  tone = 'auto',
  size = 'amount',
  showSign = false,
  hidden: forceHidden = false,
  animate = false,
  className,
}: AmountTextProps) {
  const hidden = usePrivacy().hidden || forceHidden
  const visualRef = React.useRef<HTMLSpanElement>(null)
  const previousCents = React.useRef(0)

  React.useLayoutEffect(() => {
    const node = visualRef.current
    const from = previousCents.current
    previousCents.current = cents
    if (!node || hidden || !animate || !Number.isFinite(cents)) return

    const duration = readCountDurationMs()
    if (prefersReducedMotion() || duration <= 5 || from === cents) return

    // Durante a contagem o texto pode ser mais longo que o final: ajusta pelo maior dos dois.
    // Variável à parte, removida no fim: `--fc-fit-em` é do React (muda ao ocultar).
    const box = size === 'hero' ? node.closest<HTMLElement>('.fc-hero-amount') : null
    const fit = (value: number) => estimateAmountEm(formatAmountText(value, { showSign }))
    const endFit = () => box?.style.removeProperty('--fc-fit-em-count')
    box?.style.setProperty('--fc-fit-em-count', String(Math.max(fit(from), fit(cents))))

    let frame = 0
    let start: number | null = null
    const render = (value: number) => {
      node.textContent = formatAmountText(value, { showSign })
    }
    const step = (now: number) => {
      start ??= now
      const progress = Math.min((now - start) / duration, 1)
      const eased = 1 - Math.pow(1 - progress, 3)
      render(Math.round(from + (cents - from) * eased))
      if (progress < 1) frame = requestAnimationFrame(step)
      else endFit()
    }

    render(from)
    frame = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(frame)
      node.textContent = formatAmountText(cents, { showSign })
      endFit()
    }
  }, [cents, animate, hidden, showSign, size])

  const text = hidden ? HIDDEN_MONEY : formatAmountText(cents, { showSign })

  const amount = (
    <span
      data-slot="amount-text"
      data-tone={tone}
      className={cn(
        SIZE_CLASS[size],
        resolveToneClass(tone, cents),
        size !== 'hero' && 'whitespace-nowrap',
        className,
      )}
    >
      <span ref={visualRef} aria-hidden="true">
        {text}
      </span>
      <span className="sr-only">{hidden ? HIDDEN_LABEL : describeAmount(cents)}</span>
    </span>
  )

  if (size !== 'hero') return amount

  // O ajuste usa o texto exibido: oculto, o tamanho da fonte não revela a grandeza do valor.
  return (
    <span
      className="fc-hero-amount"
      style={{ '--fc-fit-em': estimateAmountEm(text) } as React.CSSProperties}
    >
      {amount}
    </span>
  )
}
