/** Cartão "Limites" da Hoje (FC2-EX-38): só apresenta `AvailableView.limits`. */
import Link from 'next/link'

import { AmountText, GlassCard } from '@/components/fc'
import { Money } from '@/components/fc/privacy/sensitive'
import { LimitList } from '@/components/limits/limit-list'
import type { AvailableView } from '@/server/modules/budget'

import { shortDate } from './format'

export function LimitsCard({ view }: { view: AvailableView }) {
  const { limits, cycle, budget, freeCents } = view
  // Só com pelo menos uma linha que seja limite e com Flex definido.
  if (budget.flexCents <= 0 || !limits.items.some((item) => item.kind === 'CATEGORY')) return null

  return (
    <GlassCard as="section" aria-label="Limites" className="flex flex-col gap-4">
      <h2 className="fc-text-caption text-fc-text-2 uppercase">
        Limites até {shortDate(cycle.end)}
      </h2>

      <LimitList items={limits.items} markerAt={cycle.dayIndex / cycle.daysInCycle} />

      <p className="fc-text-sub text-fc-text-2 border-fc-divider border-t pt-3">
        Total livre no ciclo:{' '}
        <AmountText
          cents={freeCents}
          tone={freeCents < 0 ? 'out' : 'neutral'}
          className="fc-text-label"
        />
      </p>

      {limits.uncoveredCents > 0 ? (
        <p className="fc-text-sub text-fc-pend">
          Os limites somam <Money cents={limits.uncoveredCents} /> a mais do que está livre.
        </p>
      ) : null}

      {limits.overAllocatedCents > 0 ? (
        <div className="flex flex-col items-start">
          <p className="fc-text-sub text-fc-pend">
            As linhas somam <Money cents={limits.overAllocatedCents} /> a mais que o Flex.
          </p>
          <Link
            href="/planejar"
            className="fc-text-label text-fc-iris-hi focus-visible:outline-fc-iris rounded-fc-sm min-h-fc-touch inline-flex items-center underline outline-none focus-visible:outline-2"
          >
            Ajustar em Planejar
          </Link>
        </div>
      ) : null}
    </GlassCard>
  )
}
