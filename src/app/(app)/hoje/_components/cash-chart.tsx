/** Caixa projetado dia a dia (`cashSeries`), com a faixa do limite do cheque especial. */
import { Money, Sensitive, SensitiveElement } from '@/components/fc/privacy/sensitive'
import { AmountText, GlassCard } from '@/components/fc'
import { Section } from '@/components/insights'
import { formatAmountText } from '@/components/fc/lib/amount'
import type { AvailableView } from '@/server/modules/budget'

import { chartScale } from './chart-scale'
import { shortDate } from './format'

const WIDTH = 320
const HEIGHT = 120
const PAD = 6

export function CashChart({ view }: { view: AvailableView }) {
  const { cashSeries: series, floorCents, minBalanceCents, firstBelowFloorDate } = view
  const scale = chartScale(
    series.map((point) => point.balanceCents),
    floorCents,
    HEIGHT,
  )
  const points = series.map((point, index) => ({
    ...point,
    x: scale.x(index, WIDTH),
    y: scale.y(point.balanceCents),
  }))
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ')
  const events = points.filter((p) => p.events.length > 0)
  const minDate = series.find((point) => point.balanceCents === minBalanceCents)?.date
  const floorY = scale.y(floorCents)
  const zeroY = scale.y(0)
  const summary = [
    `Menor saldo: ${formatAmountText(minBalanceCents)}${minDate ? ` em ${shortDate(minDate)}` : ''}`,
    firstBelowFloorDate ? `Passa do limite em ${shortDate(firstBelowFloorDate)}` : null,
  ]
    .filter(Boolean)
    .join('. ')

  return (
    <div id="caixa" className="min-w-0 scroll-mt-4">
      <Section title="Caixa projetado">
        <GlassCard className="flex flex-col gap-3">
          <p className="fc-text-sub text-fc-text-2">
            Menor saldo <AmountText cents={minBalanceCents} className="fc-text-sub" />
            {minDate ? ` em ${shortDate(minDate)}` : ''}
          </p>
          {firstBelowFloorDate ? (
            <p className="fc-text-sub text-fc-out">
              Passa do limite em {shortDate(firstBelowFloorDate)}
            </p>
          ) : null}
          <SensitiveElement
            as="svg"
            viewBox={`${-PAD} ${-PAD} ${WIDTH + PAD * 2} ${HEIGHT + PAD * 2}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Caixa projetado. ${summary}.`}
            className="h-32 w-full"
          >
            <defs>
              <clipPath id="hoje-below-floor">
                <rect x={0} y={floorY} width={WIDTH} height={HEIGHT + PAD - floorY} />
              </clipPath>
            </defs>
            {floorCents < 0 ? (
              <rect
                data-slot="overdraft-band"
                x={0}
                y={zeroY}
                width={WIDTH}
                height={floorY - zeroY}
                className="fill-fc-pend/15"
              />
            ) : null}
            <line
              x1={0}
              x2={WIDTH}
              y1={zeroY}
              y2={zeroY}
              vectorEffect="non-scaling-stroke"
              className="stroke-fc-divider"
            />
            <path
              d={path}
              fill="none"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
              className="stroke-fc-info"
            />
            <path
              d={path}
              fill="none"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
              clipPath="url(#hoje-below-floor)"
              className="stroke-fc-out"
            />
            {/* Traço de comprimento zero com ponta redonda: círculo que não deforma. */}
            {events.map((p) => (
              <path
                key={p.date}
                d={`M${p.x},${p.y}h0`}
                strokeWidth={7}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                className="stroke-fc-iris-hi"
              />
            ))}
          </SensitiveElement>
          <div className="fc-text-caption text-fc-text-3 flex justify-between">
            <span>hoje</span>
            <span>{series.length > 0 ? shortDate(series[series.length - 1]!.date) : ''}</span>
          </div>
          <p className="fc-text-caption text-fc-text-3">
            Linha horizontal: saldo zero.
            {floorCents < 0 ? ' Faixa destacada: cheque especial.' : ''}
          </p>
          <table className="sr-only">
            <caption>Dias com movimento previsto</caption>
            <tbody>
              {events.map((p) => (
                <tr key={p.date}>
                  <th scope="row">{shortDate(p.date)}</th>
                  <td>
                    <Money cents={p.balanceCents} />
                  </td>
                  <td>
                    <Sensitive>{p.events.map((event) => event.label).join(', ')}</Sensitive>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </GlassCard>
      </Section>
    </div>
  )
}
