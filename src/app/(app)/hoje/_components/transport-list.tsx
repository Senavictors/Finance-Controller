'use client'

/** Corpo do sheet "Gastos de transporte" (FC2-EX-37): só apresenta e devolve os toques. */
import { AmountText, Button, Chip, Segmented } from '@/components/fc'
import { usePrivacy } from '@/components/fc/privacy/privacy-provider'
import { Sensitive } from '@/components/fc/privacy/sensitive'
import type { Purpose, TransportItem } from '@/server/modules/transport'

import { shortDate } from './format'
import {
  PURPOSE_LABEL,
  chipName,
  groupByDay,
  suggestionChanges,
  toggleChange,
  type PurposeChange,
  type SheetTab,
} from './transport-view'

const PURPOSES: readonly Purpose[] = ['WORK', 'PERSONAL']

export type TransportListProps = {
  items: readonly TransportItem[]
  tab: SheetTab
  onTab: (tab: SheetTab) => void
  /** Ids com envio em andamento. */
  busy: ReadonlySet<string>
  /** Um toque no chip. */
  onMark: (change: PurposeChange) => void
  onAccept: (changes: PurposeChange[]) => void
  /** Há valor por dia no cartão: o sheet explica a premissa (RN-07). */
  explainAllowance: boolean
}

export function TransportList({
  items,
  tab,
  onTab,
  busy,
  onMark,
  onAccept,
  explainAllowance,
}: TransportListProps) {
  const { hidden } = usePrivacy()
  const suggestions = suggestionChanges(items)
  const shown = tab === 'pending' ? items.filter((item) => item.purpose === null) : items

  return (
    <div className="flex flex-col gap-4">
      {explainAllowance ? (
        <p className="fc-text-sub text-fc-text-2">
          A conta por dia supõe que o resto do teto vai só para o trabalho.
        </p>
      ) : null}

      {suggestions.length > 0 ? (
        <Button
          size="lg"
          loading={suggestions.some((change) => busy.has(change.id))}
          onClick={() => onAccept(suggestions)}
        >
          Aceitar {suggestions.length} {suggestions.length === 1 ? 'sugestão' : 'sugestões'}
        </Button>
      ) : null}

      <Segmented<SheetTab>
        label="Filtro dos gastos"
        value={tab}
        onChange={onTab}
        options={[
          { value: 'pending', label: 'A marcar' },
          { value: 'all', label: 'Todos' },
        ]}
      />

      {shown.length === 0 ? (
        <p role="status" className="fc-text-body text-fc-text-2 py-6 text-center">
          {items.length === 0
            ? 'Nenhum gasto de transporte neste ciclo'
            : 'Tudo marcado neste ciclo'}
        </p>
      ) : (
        groupByDay(shown).map((day) => (
          <section key={day.date} className="flex flex-col">
            <h3 className="fc-text-caption text-fc-text-2 uppercase">
              {[
                shortDate(day.date),
                day.suggested === 'WORK' ? 'dia presencial' : null,
                day.suggested ? `sugestão: ${PURPOSE_LABEL[day.suggested]}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </h3>
            <ul>
              {day.items.map((item) => (
                <li
                  key={item.id}
                  className="border-fc-divider flex flex-col gap-3 border-b py-3 last:border-b-0"
                >
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="fc-text-body text-fc-text min-w-28 flex-1 wrap-break-word">
                      <Sensitive>{item.description || 'Sem descrição'}</Sensitive>
                    </span>
                    <span className="ml-auto">
                      <AmountText
                        cents={item.netCents}
                        tone={item.netCents < 0 ? 'info' : 'neutral'}
                        className="fc-text-label"
                      />
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {PURPOSES.map((purpose) => (
                      <Chip
                        key={purpose}
                        selected={item.purpose === purpose}
                        // `aria-disabled` e não `disabled`: o foco não pode se perder no envio.
                        aria-disabled={busy.has(item.id) || undefined}
                        aria-label={chipName(purpose, item, hidden)}
                        onPress={() => onMark(toggleChange(item, purpose))}
                      >
                        {PURPOSE_LABEL[purpose]}
                      </Chip>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  )
}
