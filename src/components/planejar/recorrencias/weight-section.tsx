import { AmountText, EmptyState, GlassCard, ListRow } from '@/components/fc'
import { Money, Sensitive } from '@/components/fc/privacy/sensitive'
import { Section } from '@/components/insights'
import { monthLabel } from '@/lib/period'
import type { RecurrenceOverviewResult } from '@/server/modules/recurring'

import { monthYear } from '../ui'

const PARTS = [
  { key: 'fixasCents', label: 'Fixas', color: 'var(--fc-cat-8)' },
  { key: 'parcelasCents', label: 'Parcelas', color: 'var(--fc-info)' },
  { key: 'emprestimosCents', label: 'Empréstimos', color: 'var(--fc-debt)' },
] as const

export function WeightSection({ overview }: { overview: RecurrenceOverviewResult }) {
  const { pesoPorMes, terminos } = overview
  // Só a escala do desenho; os valores vêm prontos.
  const peak = Math.max(1, ...pesoPorMes.map((month) => month.totalCents))
  const empty = pesoPorMes.every((month) => month.totalCents === 0)

  return (
    <Section title="Peso por mês" hint="Próximos 12 meses, sem os repasses.">
      {empty ? (
        <EmptyState title="Nada previsto nos próximos 12 meses" />
      ) : (
        <GlassCard className="flex min-w-0 flex-col gap-3">
          <ul aria-label="Legenda" className="fc-text-sub text-fc-text-2 flex flex-wrap gap-x-4">
            {PARTS.map((part) => (
              <li key={part.key} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="rounded-fc-pill size-2"
                  style={{ background: part.color }}
                />
                {part.label}
              </li>
            ))}
          </ul>
          <ul className="flex flex-col gap-3">
            {pesoPorMes.map((month) => (
              <li key={month.mes} className="flex min-w-0 flex-col gap-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="fc-text-label text-fc-text">
                    {monthLabel(month.mes, { short: true })}/{month.mes.slice(0, 4)}
                  </span>
                  <AmountText cents={month.totalCents} tone="neutral" />
                </div>
                <div
                  aria-hidden="true"
                  className="rounded-fc-pill bg-fc-glass-strong flex h-2 overflow-hidden"
                >
                  {PARTS.map((part) =>
                    month[part.key] > 0 ? (
                      <span
                        key={part.key}
                        data-part={part.key}
                        style={{
                          width: `${(month[part.key] / peak) * 100}%`,
                          background: part.color,
                        }}
                      />
                    ) : null,
                  )}
                </div>
                <p
                  aria-hidden="true"
                  className="fc-text-caption text-fc-text-2 flex flex-wrap gap-x-3"
                >
                  {PARTS.filter((part) => month[part.key] > 0).map((part) => (
                    <span key={part.key}>
                      {part.label} <Money cents={month[part.key]} />
                    </span>
                  ))}
                </p>
              </li>
            ))}
          </ul>
        </GlassCard>
      )}

      <GlassCard padding="none" className="min-w-0 px-4 py-3">
        <h3 className="fc-text-label text-fc-text">Quando acaba</h3>
        {terminos.length === 0 ? (
          <p className="fc-text-sub text-fc-text-2">Nenhum parcelamento ou empréstimo em aberto.</p>
        ) : (
          <ul>
            {terminos.map((item) => (
              <li
                key={`${item.tipo}:${item.id}`}
                className="border-fc-divider border-b last:border-b-0"
              >
                <ListRow
                  wrap
                  divider={false}
                  title={item.nome}
                  subtitle={`${item.tipo === 'parcela' ? 'Parcelamento' : 'Empréstimo'} · termina em ${monthYear(item.mesFinal)}`}
                  detail={
                    <Sensitive>
                      {item.parcelasRestantes === 1
                        ? 'Falta 1 parcela'
                        : `Faltam ${item.parcelasRestantes} parcelas`}
                    </Sensitive>
                  }
                  trailing={
                    <span className="flex flex-col items-end">
                      <span className="fc-text-caption text-fc-text-2">libera por mês</span>
                      <AmountText cents={item.liberaPorMesCents} tone="in" />
                    </span>
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </GlassCard>
    </Section>
  )
}
