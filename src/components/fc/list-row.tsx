import { Sensitive } from '@/components/fc/privacy/sensitive'
import * as React from 'react'

import { cn } from '@/lib/utils'

export type ListRowProps = {
  leading?: React.ReactNode
  title: React.ReactNode
  subtitle?: React.ReactNode
  /** Selo ao lado do subtítulo; desce para a linha de baixo quando não cabe. */
  tag?: React.ReactNode
  /** Linha extra abaixo do subtítulo. Quebra em vez de cortar. */
  detail?: React.ReactNode
  trailing?: React.ReactNode
  /**
   * Título e subtítulo sem limite de linhas (padrão: duas e reticências). Use quando a linha é o
   * único lugar onde o texto pode ser lido por inteiro.
   */
  wrap?: boolean
  /** Quando presente, a linha inteira vira um botão. */
  onPress?: () => void
  /** Divisor inferior `--fc-divider` (padrão: true; some na última linha do contêiner). */
  divider?: boolean
  className?: string
}

/**
 * Linha padrão de listas. Altura mínima 56px. Sem vidro: não usa backdrop-filter,
 * para não pesar em listas longas; coloque as linhas dentro de um único GlassCard.
 * Quem cede é o texto (até duas linhas); quando ele ficaria estreito demais, o `trailing`
 * (valor) desce inteiro para a linha de baixo.
 */
export function ListRow({
  leading,
  title,
  subtitle,
  tag,
  detail,
  trailing,
  wrap = false,
  onPress,
  divider = true,
  className,
}: ListRowProps) {
  const classes = cn(
    'flex min-h-14 w-full flex-wrap content-center items-center gap-x-3 gap-y-1 py-2 text-left',
    divider && 'border-b border-fc-divider last:border-b-0',
    onPress &&
      'transition-[scale,background-color] duration-(--fc-dur-fast) ease-fc active:scale-(--fc-press-scale) active:bg-fc-glass-strong outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fc-iris',
    className,
  )

  const lines = wrap ? 'wrap-break-word' : 'line-clamp-2 wrap-break-word'

  const body = (
    <>
      {leading ? <span className="shrink-0">{leading}</span> : null}
      <span className="flex min-w-28 flex-1 flex-col gap-0.5">
        <span className={cn('fc-text-body text-fc-text', lines)}>
          <Sensitive>{title}</Sensitive>
        </span>
        {subtitle || tag ? (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {subtitle ? (
              <span className={cn('fc-text-sub text-fc-text-2 max-w-full min-w-0', lines)}>
                <Sensitive>{subtitle}</Sensitive>
              </span>
            ) : null}
            {tag}
          </span>
        ) : null}
        {detail ? <span className="fc-text-sub text-fc-text-2">{detail}</span> : null}
      </span>
      {trailing ? <span className="ml-auto shrink-0 text-right">{trailing}</span> : null}
    </>
  )

  if (onPress) {
    return (
      <button type="button" data-slot="list-row" onClick={onPress} className={classes}>
        {body}
      </button>
    )
  }

  return (
    <div data-slot="list-row" className={classes}>
      {body}
    </div>
  )
}
