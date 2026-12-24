/** "Caixa no fim do ciclo" com a composição que a engine devolve em `cashBreakdown`. */
import { AmountText, GlassCard } from '@/components/fc'
import { Section } from '@/components/insights'
import type { AvailableView } from '@/server/modules/budget'

import { shortDate } from './format'

export function CycleCash({ view }: { view: AvailableView }) {
  const parts = view.cashBreakdown
  // Saídas vêm positivas da engine; o sinal aqui é só de exibição.
  const rows = [
    { label: 'Saldo atual', cents: parts.balanceCents },
    { label: 'Entradas previstas', cents: parts.inflowsCents },
    { label: 'Faturas', cents: -parts.statementsCents },
    { label: 'Fixas e assinaturas', cents: -parts.fixedCents },
    { label: 'Parcelas', cents: -parts.installmentsCents },
    { label: 'DAS e impostos', cents: -parts.taxCents },
  ].filter((row, index) => index === 0 || row.cents !== 0)

  return (
    <Section title="Caixa no fim do ciclo" hint={`Previsto para ${shortDate(view.cycle.end)}`}>
      <GlassCard className="flex flex-col gap-3">
        <AmountText cents={view.cashEndOfCycleCents} />
        <dl className="flex flex-col gap-2">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-3">
              <dt className="fc-text-sub text-fc-text-2">{row.label}</dt>
              <dd>
                <AmountText cents={row.cents} tone="neutral" className="fc-text-label" />
              </dd>
            </div>
          ))}
        </dl>
      </GlassCard>
    </Section>
  )
}
