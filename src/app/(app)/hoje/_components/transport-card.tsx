/** Cartão de transporte da Hoje (FC2-EX-37): só apresenta o `TransportOverview`. */
import Link from 'next/link'

import { AmountText, Button, GlassCard, ProgressBar } from '@/components/fc'
import { formatAmountText } from '@/components/fc/lib/amount'
import { Money, Sensitive } from '@/components/fc/privacy/sensitive'
import type { TransportOverview } from '@/server/modules/transport'

import { plural, shortDate } from './format'
import { TransportSheet } from './transport-sheet'
import { cardState, type CardState } from './transport-view'

export function TransportCard({ overview }: { overview: TransportOverview }) {
  const state = cardState(overview)
  if (!state) return null
  const { limitCents, spentCents, cycle, days } = overview

  return (
    <GlassCard
      as="section"
      aria-label="Transporte"
      data-state={state}
      className="flex flex-col gap-3"
    >
      <h2 className="fc-text-caption text-fc-text-2 uppercase">
        Transporte até {shortDate(cycle.end)}
      </h2>

      <Headline state={state} overview={overview} />

      {limitCents !== null ? (
        <div className="flex flex-col gap-2">
          <ProgressBar
            value={spentCents / limitCents}
            markerAt={cycle.dayIndex / cycle.daysInCycle}
            tone={overview.status === 'OVER' ? 'out' : overview.status === 'WARN' ? 'pend' : 'iris'}
            label="Teto de transporte usado no ciclo"
          />
          <p className="fc-text-sub text-fc-text-2">
            <AmountText cents={spentCents} tone="neutral" className="fc-text-sub" /> de{' '}
            <AmountText cents={limitCents} tone="neutral" className="fc-text-sub" />
            {overview.status === 'WARN' && state !== 'OVER' ? (
              <span className="text-fc-pend"> · perto do teto</span>
            ) : null}
            {overview.status === 'OVER' && state !== 'OVER' ? (
              <span className="text-fc-out"> · teto atingido</span>
            ) : null}
          </p>
        </div>
      ) : null}

      <Split split={overview.byPurpose} />

      {state !== 'NO_LIMIT' && overview.averageWorkPerDayCents ? (
        <p className="fc-text-sub text-fc-text-2">
          Média de <Money cents={overview.averageWorkPerDayCents} /> por dia de trabalho
          {overview.isPartial ? ' (parcial)' : ''}.
          {overview.daysThatFit !== null && days && days.remaining > 0
            ? ` ${fitText(overview.daysThatFit, days.remaining)}`
            : ''}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <TransportSheet
          items={overview.items}
          pendingCount={overview.pendingCount}
          explainAllowance={limitCents !== null && days !== null}
        />
        {state === 'NO_LIMIT' ? (
          <Button asChild variant="ghost">
            <Link href="/planejar">Definir teto</Link>
          </Button>
        ) : null}
      </div>
    </GlassCard>
  )
}

function fitText(fit: number, remaining: number): string {
  if (remaining === 1) return fit === 1 ? 'Cabe o dia que falta.' : 'Não cabe o dia que falta.'
  return `${fit === 1 ? 'Cabe' : 'Cabem'} ${fit} dos ${remaining} dias.`
}

/** Número principal com o texto que o explica; o valor nunca quebra no meio. */
function Figure({
  cents,
  before,
  after,
  tone = 'neutral',
}: {
  cents: number
  before?: string
  after?: string
  tone?: 'neutral' | 'out'
}) {
  return (
    <p className={tone === 'out' ? 'fc-text-body text-fc-out' : 'fc-text-body text-fc-text-2'}>
      {before ? `${before} ` : null}
      <AmountText cents={cents} tone={tone} />
      {after ? ` ${after}` : null}
    </p>
  )
}

function Headline({ state, overview }: { state: CardState; overview: TransportOverview }) {
  const { days, spentCents, spentTodayCents, cycle } = overview
  const remaining = overview.remainingCents ?? 0
  const sub = 'fc-text-sub text-fc-text-2'
  const noDays = `Nenhum dia presencial até ${shortDate(cycle.end)}`

  if (state === 'NO_LIMIT') return <Figure cents={spentCents} after="gastos no ciclo" />

  if (state === 'OVER') {
    return (
      <div className="flex flex-col gap-1">
        <Figure cents={-remaining} before="Passou" after="do teto" tone="out" />
        {days ? (
          <p className={sub}>
            {days.remaining === 0
              ? noDays
              : `Ainda ${days.remaining === 1 ? 'falta' : 'faltam'} ${plural(days.remaining, 'dia presencial', 'dias presenciais')}`}
          </p>
        ) : null}
      </div>
    )
  }

  if (state === 'NO_RULE') return <Figure cents={remaining} before="Restam" after="do teto" />

  if (state === 'NO_DAYS' || !days) {
    return (
      <div className="flex flex-col gap-1">
        <Figure cents={remaining} before="Restam" />
        <p className={sub}>{noDays}</p>
      </div>
    )
  }

  const perDay = overview.allowancePerDayCents ?? 0
  return (
    <div className="flex flex-col gap-1">
      {perDay > 0 ? (
        <Figure cents={perDay} after="por dia presencial" />
      ) : (
        <p className="fc-text-h2 text-fc-text">O teto acabou</p>
      )}
      <p className={sub}>
        <Sensitive>
          {`${days.remaining === 1 ? 'Falta' : 'Faltam'} ${plural(days.remaining, 'dia', 'dias')}${
            spentTodayCents > 0 ? ` · hoje já foram ${formatAmountText(spentTodayCents)}` : ''
          }`}
        </Sensitive>
      </p>
    </div>
  )
}

/** Divisão por finalidade, sem o "R$"; cada par rótulo e valor anda junto. */
function Split({ split }: { split: TransportOverview['byPurpose'] }) {
  const parts = [
    ['Trabalho', split.workCents],
    ['Pessoal', split.personalCents],
    ['A marcar', split.unmarkedCents],
  ] as const
  return (
    <p className="fc-text-sub text-fc-text-2 flex flex-wrap gap-x-3 tabular-nums">
      {parts.map(([label, cents]) => (
        <span key={label} className="whitespace-nowrap">
          <Sensitive>{`${label} ${formatAmountText(cents).replace(/R\$\s/, '')}`}</Sensitive>
        </span>
      ))}
    </p>
  )
}
