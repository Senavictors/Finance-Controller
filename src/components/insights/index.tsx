/**
 * Blocos de análise (ADR-033): gráficos e listas compostos só com tokens `--fc-*` e primitivos
 * de `@/components/fc`. Sem estado e sem JavaScript no cliente: tudo é HTML/CSS/SVG renderizado
 * no servidor, leve no iPhone. Cada gráfico tem um resumo em texto para leitor de tela.
 */
import { Money, Sensitive, SensitiveElement } from '@/components/fc/privacy/sensitive'
import * as React from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'

import { AmountText, Banner, type BannerTone, resolveCategoryColorKey } from '@/components/fc'
import { formatAmountText } from '@/components/fc/lib/amount'
import { monthLabel } from '@/lib/period'
import { cn } from '@/lib/utils'
import type { Insight, InsightTone, MonthPoint } from '@/server/modules/reports'

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`

/** Cor de categoria: a cadastrada ou, na falta, uma da paleta pela posição. */
export function colorVar(colorKey: string | null | undefined, index = 0): string {
  const key = colorKey ? resolveCategoryColorKey(colorKey) : `cat-${(index % 9) + 1}`
  return `var(--fc-${key})`
}

/** Cor de uma categoria, igual em todas as telas: a cadastrada, nunca a posição na lista. */
export const categoryColorKey = (category: { colorKey?: string | null }) =>
  resolveCategoryColorKey(category.colorKey)

// ---------- Seção ----------

export function Section({
  title,
  hint,
  href,
  hrefLabel = 'Ver tudo',
  children,
  className,
}: {
  title: string
  hint?: string
  href?: string
  hrefLabel?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={cn('flex min-w-0 flex-col gap-3', className)}>
      <div className="flex items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="fc-text-h2 text-fc-text">{title}</h2>
          {hint ? (
            <p className="fc-text-sub text-fc-text-2">
              <Sensitive>{hint}</Sensitive>
            </p>
          ) : null}
        </div>
        {href ? (
          <Link
            href={href}
            className="fc-text-label text-fc-iris-hi focus-visible:outline-fc-iris rounded-fc-sm min-h-fc-touch inline-flex shrink-0 items-center gap-0.5 outline-none focus-visible:outline-2"
          >
            {hrefLabel}
            <ChevronRight aria-hidden="true" className="size-4" />
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  )
}

// ---------- Número em destaque ----------

/** Total de estornos e reembolsos do período: fica fora da renda (FC2-EX-22). */
export function RefundsNote({ cents }: { cents: number }) {
  if (cents <= 0) return null
  return (
    <p className="fc-text-sub text-fc-text-2">
      <span className="text-fc-info">Estornos e reembolsos</span>: <Money cents={cents} />, já
      abatidos dos gastos. Não contam como renda.
    </p>
  )
}

/**
 * Rótulo e valor. O valor nunca trunca: numa fileira `flex flex-wrap`, os blocos dividem o espaço
 * por igual e descem de linha quando o número não cabe.
 */
export function Stat({
  label,
  cents,
  tone = 'neutral',
  hint,
}: {
  label: string
  cents: number
  tone?: 'in' | 'out' | 'neutral' | 'auto'
  hint?: string
}) {
  return (
    <div className="flex min-w-min flex-1 flex-col gap-1">
      <span className="fc-text-caption text-fc-text-2 uppercase">{label}</span>
      <AmountText cents={cents} tone={tone} />
      {hint ? (
        <span className="fc-text-sub text-fc-text-3">
          <Sensitive>{hint}</Sensitive>
        </span>
      ) : null}
    </div>
  )
}

// ---------- Entradas x gastos por mês ----------

export function MonthBars({
  points,
  current,
  labels = {
    title: 'Entradas e gastos por mês',
    expense: 'Gastos',
    over: 'Gastos acima da renda',
  },
}: {
  points: MonthPoint[]
  current?: string
  labels?: { title: string; expense: string; over: string }
}) {
  const peak = Math.max(1, ...points.flatMap((point) => [point.income, point.expense]))
  return (
    <figure className="flex flex-col gap-3">
      <div className="flex h-44 items-end gap-1.5" role="img" aria-label={labels.title}>
        {points.map((point) => (
          <SensitiveElement
            key={point.month}
            className="flex h-full min-w-0 flex-1 flex-col justify-end gap-1.5"
            title={`${monthLabel(point.month, { year: true })}: entrou ${formatAmountText(point.income)}, saiu ${formatAmountText(point.expense)}`}
          >
            <div className="flex min-h-0 flex-1 items-end justify-center gap-0.5">
              <span
                className="bg-fc-in rounded-fc-xs w-1/2 max-w-3 min-w-1"
                style={{ height: `${Math.max(1, (point.income / peak) * 100)}%` }}
              />
              <span
                className={cn(
                  'rounded-fc-xs w-1/2 max-w-3 min-w-1',
                  point.net < 0 ? 'bg-fc-out' : 'bg-fc-iris',
                )}
                style={{ height: `${Math.max(1, (point.expense / peak) * 100)}%` }}
              />
            </div>
            <span
              className={cn(
                'fc-text-caption text-center uppercase',
                point.month === current ? 'text-fc-text' : 'text-fc-text-3',
              )}
            >
              {monthLabel(point.month, { short: true }).slice(0, 1)}
            </span>
          </SensitiveElement>
        ))}
      </div>
      <figcaption className="fc-text-sub text-fc-text-2 flex flex-wrap gap-x-4 gap-y-1">
        <Legend className="bg-fc-in" label="Entradas" />
        <Legend className="bg-fc-iris" label={labels.expense} />
        <Legend className="bg-fc-out" label={labels.over} />
      </figcaption>
      <table className="sr-only">
        <caption>{labels.title}</caption>
        <tbody>
          {points.map((point) => (
            <tr key={point.month}>
              <th scope="row">{monthLabel(point.month, { year: true })}</th>
              <td>
                <Money cents={point.income} />
              </td>
              <td>
                <Money cents={point.expense} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

function Legend({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={cn('rounded-fc-pill size-2', className)} />
      {label}
    </span>
  )
}

// ---------- Rosca ----------

export interface DonutSlice {
  key: string
  label: string
  value: number
  colorKey?: string | null
}

export function Donut({
  slices,
  size = 168,
  children,
}: {
  slices: DonutSlice[]
  size?: number
  children?: React.ReactNode
}) {
  const total = slices.reduce((sum, slice) => sum + Math.max(0, slice.value), 0)
  const stroke = 18
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const gap = slices.length > 1 ? 3 : 0
  const arcs = slices.reduce<Array<{ slice: DonutSlice; start: number; length: number }>>(
    (list, slice) => {
      const previous = list.at(-1)
      const start = previous ? previous.start + previous.length : 0
      const length = total > 0 ? (Math.max(0, slice.value) / total) * circumference : 0
      return [...list, { slice, start, length }]
    },
    [],
  )
  return (
    <SensitiveElement
      className="relative inline-grid shrink-0 place-items-center"
      style={{ width: size, height: size }}
      role="img"
      aria-label={slices
        .map((slice) => `${slice.label} ${percent(total ? slice.value / total : 0)}`)
        .join(', ')}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          className="stroke-fc-glass-strong"
        />
        {arcs.map(({ slice, start, length }, index) => {
          const dash = Math.max(0, length - gap)
          return (
            <circle
              key={slice.key}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              strokeWidth={stroke}
              stroke={colorVar(slice.colorKey, index)}
              strokeDasharray={`${dash} ${circumference - dash}`}
              strokeDashoffset={-start}
            />
          )
        })}
      </svg>
      {children ? <div className="absolute inset-0 grid place-items-center">{children}</div> : null}
    </SensitiveElement>
  )
}

// ---------- Lista com barras ----------

export interface BarRow {
  key: string
  label: string
  cents: number
  /** 0..1, largura da barra. */
  ratio: number
  detail?: string
  colorKey?: string | null
  leading?: React.ReactNode
}

export function BarList({ rows, tone }: { rows: BarRow[]; tone?: 'in' | 'iris' }) {
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row, index) => (
        <li key={row.key} className="flex items-center gap-3">
          {row.leading ? <span className="shrink-0">{row.leading}</span> : null}
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="fc-text-body text-fc-text min-w-28 flex-1 wrap-break-word">
                {row.label}
              </span>
              <AmountText
                cents={row.cents}
                tone="neutral"
                className="fc-text-label ml-auto shrink-0"
              />
            </div>
            <div className="rounded-fc-pill bg-fc-glass-strong h-1.5 overflow-hidden">
              <div
                className={cn(
                  'rounded-fc-pill h-full',
                  tone === 'in' && 'bg-fc-in',
                  tone === 'iris' && 'bg-fc-iris',
                )}
                style={{
                  width: `${Math.max(2, Math.min(1, row.ratio) * 100)}%`,
                  ...(tone ? {} : { background: colorVar(row.colorKey, index) }),
                }}
              />
            </div>
            {row.detail ? (
              <span className="fc-text-sub text-fc-text-3">
                <Sensitive>{row.detail}</Sensitive>
              </span>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  )
}

// ---------- Barra empilhada ----------

export function StackedBar({ parts }: { parts: Array<DonutSlice & { hint?: string }> }) {
  const total = parts.reduce((sum, part) => sum + Math.max(0, part.value), 0)
  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-fc-pill bg-fc-glass-strong flex h-3 gap-0.5 overflow-hidden">
        {parts.map((part, index) => (
          <span
            key={part.key}
            style={{
              width: `${total ? (part.value / total) * 100 : 0}%`,
              background: colorVar(part.colorKey, index),
            }}
          />
        ))}
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
        {parts.map((part, index) => (
          <li key={part.key} className="flex min-w-0 flex-col gap-0.5">
            <span className="fc-text-sub text-fc-text-2 inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="rounded-fc-pill size-2 shrink-0"
                style={{ background: colorVar(part.colorKey, index) }}
              />
              <span className="min-w-0 wrap-break-word">{part.label}</span>
            </span>
            <span className="fc-text-label text-fc-text fc-tabular">
              <Sensitive>{percent(total ? part.value / total : 0)}</Sensitive>
              <span className="text-fc-text-3">
                {' '}
                · <Money cents={part.value} />
              </span>
            </span>
            {part.hint ? <span className="fc-text-caption text-fc-text-3">{part.hint}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

// ---------- Colunas simples (dia da semana) ----------

export function Columns({
  items,
}: {
  items: Array<{ key: string; label: string; value: number }>
}) {
  const peak = Math.max(1, ...items.map((item) => item.value))
  return (
    <div className="flex h-32 items-end gap-2" role="img" aria-label="Gasto por dia da semana">
      {items.map((item) => (
        <SensitiveElement
          key={item.key}
          className="flex h-full min-w-0 flex-1 flex-col justify-end gap-1.5"
          title={`${item.label}: ${formatAmountText(item.value)}`}
        >
          <span
            className={cn(
              'rounded-fc-xs w-full',
              item.value === peak ? 'bg-fc-iris-hi' : 'bg-fc-iris-soft',
            )}
            style={{ height: `${Math.max(2, (item.value / peak) * 100)}%` }}
          />
          <span className="fc-text-caption text-fc-text-3 text-center uppercase">
            {item.label.slice(0, 3)}
          </span>
        </SensitiveElement>
      ))}
    </div>
  )
}

// ---------- Diagnóstico ----------

const INSIGHT_TONE: Record<InsightTone, BannerTone> = {
  critical: 'out',
  warning: 'pend',
  info: 'info',
  positive: 'in',
}

export function InsightCard({ insight }: { insight: Insight }) {
  return (
    <Banner tone={INSIGHT_TONE[insight.tone]} title={insight.title}>
      <p>
        <Sensitive>{insight.detail}</Sensitive>
      </p>
      {insight.action ? (
        <p className="text-fc-text mt-1.5">
          <Sensitive>{insight.action}</Sensitive>
        </p>
      ) : null}
    </Banner>
  )
}
