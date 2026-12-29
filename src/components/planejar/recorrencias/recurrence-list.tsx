import { CalendarClock } from 'lucide-react'

import { AmountText, EmptyState, GlassCard, ListRow } from '@/components/fc'
import { Money, Sensitive } from '@/components/fc/privacy/sensitive'
import { Section } from '@/components/insights'
import { shortDay } from '@/lib/period'
import type {
  OverviewItem,
  RecurrenceHealthResult,
  RecurrenceOverviewResult,
} from '@/server/modules/recurring'

import { monthYear } from '../ui'
import { Badge } from './badge'
import { GROUPS, HEALTH, STATUS } from './labels'

type Health = RecurrenceHealthResult['recorrencias'][number]

/** Tipos que representam gasto ou repasse: renda e imposto ficam fora desta tela. */
const WARNED_KINDS = ['BILL', 'SUBSCRIPTION', 'LOAN_INSTALLMENT', 'TRANSFER']

export function RecurrenceList({
  overview,
  health,
}: {
  overview: RecurrenceOverviewResult
  /** `null` quando a conferência falhou: a lista aparece sem os avisos. */
  health: RecurrenceHealthResult | null
}) {
  const bySeries = new Map(health?.recorrencias.map((item) => [item.serieId, item]))
  const items = GROUPS.flatMap((group) => overview[group.key].itens)
  const listed = new Set(items.map((item) => item.serieId))
  // Quem parou costuma não ter lançamento no ciclo: o aviso não pode sumir junto.
  const outside = (health?.recorrencias ?? []).filter(
    (item) =>
      item.situacao !== 'em-dia' && !listed.has(item.serieId) && WARNED_KINDS.includes(item.tipo),
  )

  return (
    <Section title="Por recorrência" hint="Os avisos não mudam nada sozinhos.">
      {health === null ? (
        <p className="fc-text-sub text-fc-pend">Não foi possível conferir avisos de mudança.</p>
      ) : null}

      {items.length === 0 && outside.length === 0 ? (
        <EmptyState
          icon={<CalendarClock />}
          title="Nada recorrente neste ciclo"
          description="Crie uma recorrência a partir das sugestões ou no Planejar."
        />
      ) : (
        GROUPS.map(({ key, label }) => (
          <GlassCard key={key} padding="none" className="min-w-0 px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="fc-text-label text-fc-text">{label}</h3>
              <AmountText cents={overview[key].totalCents} tone="neutral" />
            </div>
            {overview[key].itens.length === 0 ? (
              <p className="fc-text-sub text-fc-text-2">Nada neste ciclo.</p>
            ) : (
              <ul>
                {overview[key].itens.map((item) => (
                  <li key={item.id} className="border-fc-divider border-b last:border-b-0">
                    <ItemRow
                      item={item}
                      health={item.serieId ? bySeries.get(item.serieId) : undefined}
                    />
                  </li>
                ))}
              </ul>
            )}
          </GlassCard>
        ))
      )}

      {outside.length > 0 ? (
        <GlassCard padding="none" className="min-w-0 px-4 py-3">
          <h3 className="fc-text-label text-fc-text">Avisos sem cobrança neste ciclo</h3>
          <ul>
            {outside.map((item) => (
              <li key={item.serieId} className="border-fc-divider border-b last:border-b-0">
                <ListRow
                  wrap
                  divider={false}
                  title={item.nome}
                  subtitle={item.conta}
                  tag={<HealthBadge health={item} />}
                  detail={<HealthDetail health={item} />}
                  trailing={<AmountText cents={item.valorCadastradoCents} tone="neutral" />}
                />
              </li>
            ))}
          </ul>
        </GlassCard>
      ) : null}
    </Section>
  )
}

function ItemRow({ item, health }: { item: OverviewItem; health: Health | undefined }) {
  const status = STATUS[item.situacao]
  const parcel = item.parcela
  const parcelText = parcel
    ? [
        parcel.total === null
          ? `Parcela ${parcel.numero}`
          : `Parcela ${parcel.numero} de ${parcel.total}`,
        parcel.mesFinal ? `termina em ${monthYear(parcel.mesFinal)}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : null
  const warned = health !== undefined && health.situacao !== 'em-dia'

  return (
    <ListRow
      wrap
      divider={false}
      title={item.nome}
      subtitle={[shortDay(item.data), item.conta].filter(Boolean).join(' · ')}
      tag={
        <>
          <Badge {...status} />
          {warned ? <HealthBadge health={health} /> : null}
        </>
      }
      detail={
        parcelText || warned ? (
          <span className="flex flex-col">
            {parcelText ? <span>{parcelText}</span> : null}
            {warned ? <HealthDetail health={health} /> : null}
          </span>
        ) : undefined
      }
      trailing={<AmountText cents={item.valorCents} tone="neutral" />}
    />
  )
}

function HealthBadge({ health }: { health: Health }) {
  return health.situacao === 'em-dia' ? null : <Badge {...HEALTH[health.situacao]} />
}

function HealthDetail({ health }: { health: Health }) {
  if (health.mudanca) {
    return (
      <span>
        De <Money cents={health.mudanca.antigoCents} /> <span aria-hidden="true">→</span>
        <span className="sr-only">para</span> <Money cents={health.mudanca.novoCents} />
      </span>
    )
  }
  if (!health.dataPrevista) return null
  return (
    <span>
      <Sensitive>
        {health.situacao === 'parou'
          ? `Sem cobrança desde a data prevista, ${shortDay(health.dataPrevista)}.`
          : `Sem lançamentos importados até ${shortDay(health.dataPrevista)}.`}
      </Sensitive>
    </span>
  )
}
