/**
 * Hero do Disponível (FC2-F3-04). Só apresenta o que `getAvailable` devolve: modo, aura, livre,
 * R$/dia, ritmo e falta. O atributo `data-aura-state` comanda a aura do shell (`shell.css`).
 */
import Link from 'next/link'

import { AmountText, Button, Chip, GlassCard, ProgressBar } from '@/components/fc'
import { daysBetween, type AvailableView } from '@/server/modules/budget'

import { DueRow } from './due-row'
import { plural, shortDate } from './format'

const VISIBLE_DUE = 3

const STATE_LABEL = { calm: 'Tranquilo', tense: 'Atenção', hot: 'Atenção' } as const

export function Hero({ view }: { view: AvailableView }) {
  const squeeze = view.mode === 'APERTO' ? view.squeeze : null
  const flexUndefined = view.budget.isVirtual && view.budget.flexCents === 0

  return (
    <GlassCard
      as="section"
      variant="strong"
      padding="lg"
      aria-label="Disponível"
      data-mode={view.mode}
      data-aura-state={view.state}
      className="flex flex-col gap-4"
    >
      {squeeze ? (
        <Squeeze view={view} squeeze={squeeze} />
      ) : flexUndefined ? (
        <DefineFlex view={view} />
      ) : (
        <Normal view={view} />
      )}
      {squeeze && flexUndefined ? (
        <p className="fc-text-sub text-fc-text-2">
          O Flex deste ciclo ainda não foi definido.{' '}
          <Link href="/planejar" className="text-fc-iris-hi underline">
            Definir Flex
          </Link>
        </p>
      ) : null}
    </GlassCard>
  )
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <h2 className="fc-text-caption text-fc-text-2 uppercase">{children}</h2>
}

function Normal({ view }: { view: AvailableView }) {
  const { budget, cycle, pace, freeCents } = view
  const negative = freeCents < 0
  // Estado sempre em texto também: a cor da aura não carrega informação sozinha.
  const status = STATE_LABEL[view.state]

  return (
    <>
      <div className="flex flex-col gap-1">
        <Eyebrow>Livre para gastar até {shortDate(cycle.end)}</Eyebrow>
        <AmountText cents={freeCents} tone={negative ? 'out' : 'neutral'} size="hero" animate />
        {negative ? <p className="fc-text-sub text-fc-out">Acima do que cabe no ciclo.</p> : null}
        <p className="fc-text-body text-fc-text-2">
          <AmountText
            cents={Math.max(0, view.perDayCents)}
            tone="neutral"
            className="fc-text-body"
          />
          /dia · {plural(cycle.daysRemaining, 'dia', 'dias')}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Chip>limite: {view.limitedBy}</Chip>
        <Chip tone={view.state === 'calm' ? 'in' : 'pend'}>{status}</Chip>
      </div>

      {pace !== null && budget.flexCents > 0 ? (
        <div className="flex flex-col gap-2">
          <ProgressBar
            value={budget.spentFlexCents / budget.flexCents}
            markerAt={cycle.dayIndex / cycle.daysInCycle}
            tone={pace > 1 ? 'pend' : 'iris'}
            label="Flex usado no ciclo"
          />
          <p className="fc-text-sub text-fc-text-2">
            Ritmo {pace.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}x do ideal,{' '}
            {pace > 1 ? 'acima do ritmo' : 'dentro do ritmo'}.{' '}
            <AmountText cents={budget.spentFlexCents} tone="neutral" className="fc-text-sub" />{' '}
            gastos de <AmountText cents={budget.flexCents} tone="neutral" className="fc-text-sub" />
          </p>
        </div>
      ) : (
        <p className="fc-text-sub text-fc-text-2">
          Defina o Flex em{' '}
          <Link href="/planejar" className="text-fc-iris-hi underline">
            Planejar
          </Link>{' '}
          para acompanhar o ritmo.
        </p>
      )}
    </>
  )
}

/** Orçamento virtual sem herança: `livre` zero não quer dizer "nada a gastar". */
function DefineFlex({ view }: { view: AvailableView }) {
  return (
    <>
      <div className="flex flex-col gap-2">
        <Eyebrow>Quanto posso gastar</Eyebrow>
        <p className="fc-text-h2 text-fc-text">Defina o Flex do ciclo para ver esse número</p>
        <p className="fc-text-sub text-fc-text-2">
          Caixa previsto em {shortDate(view.cycle.end)}:{' '}
          <AmountText cents={view.cashEndOfCycleCents} className="fc-text-sub" />
        </p>
      </div>
      <Button asChild size="lg">
        <Link href="/planejar">Definir Flex</Link>
      </Button>
    </>
  )
}

function Squeeze({
  view,
  squeeze,
}: {
  view: AvailableView
  squeeze: NonNullable<AvailableView['squeeze']>
}) {
  const days = daysBetween(view.today, squeeze.incomeDate)
  const first = squeeze.dueBefore.slice(0, VISIBLE_DUE)
  const rest = squeeze.dueBefore.slice(VISIBLE_DUE)

  return (
    <>
      <div className="flex flex-col gap-1">
        <Eyebrow>Falta até o salário</Eyebrow>
        <AmountText cents={squeeze.shortfallCents} tone="pend" size="hero" animate />
        <p className="fc-text-sub text-fc-text-2">
          {days > 0
            ? `Renda prevista ${shortDate(squeeze.incomeDate)} · em ${plural(days, 'dia', 'dias')}`
            : days === 0
              ? 'Renda prevista para hoje'
              : `Renda atrasada desde ${shortDate(squeeze.incomeDate)}`}
        </p>
      </div>

      {first.length > 0 ? (
        <div className="flex flex-col">
          <h3 className="fc-text-label text-fc-text">O que vence antes</h3>
          <ul>
            {first.map((item) => (
              <DueRow key={`${item.source}:${item.id}`} item={item} />
            ))}
          </ul>
          {rest.length > 0 ? (
            <details>
              <summary className="fc-text-label text-fc-iris-hi flex min-h-11 cursor-pointer items-center">
                Ver todos ({squeeze.dueBefore.length})
              </summary>
              <ul>
                {rest.map((item) => (
                  <DueRow key={`${item.source}:${item.id}`} item={item} />
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}

      <Button asChild variant="glass">
        <a href="#caixa">Ver caixa</a>
      </Button>
    </>
  )
}
