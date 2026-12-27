import { AmountText, Chip, GlassCard } from '@/components/fc'

import type { ImportDuplicate, ImportPossibleDuplicate } from './api-types'
import { formatDay, plural } from './import-messages'

function Item({ item, children }: { item: ImportDuplicate; children?: React.ReactNode }) {
  return (
    <li className="border-fc-divider flex min-w-0 flex-col gap-2 border-t py-3">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="fc-text-body text-fc-text break-words">{item.description}</p>
          <p className="fc-text-sub text-fc-text-2">{formatDay(item.date)}</p>
        </div>
        <AmountText cents={item.amountCents} />
      </div>
      {children}
    </li>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <GlassCard padding="sm">
      <details>
        <summary className="fc-text-label text-fc-text min-h-fc-touch flex cursor-pointer items-center">
          {title}
        </summary>
        {children}
      </details>
    </GlassCard>
  )
}

/** Itens que não entram sozinhos: os repetidos e os parecidos; marcados, são gravados. */
export function ImportDuplicates({
  duplicates,
  possible,
  forced,
  disabled,
  onToggle,
}: {
  duplicates: ImportDuplicate[]
  possible: ImportPossibleDuplicate[]
  forced: string[]
  disabled: boolean
  onToggle: (externalId: string) => void
}) {
  return (
    <>
      {duplicates.length > 0 ? (
        <Section title={plural(duplicates.length, 'duplicado', 'duplicados') + ' (não entram)'}>
          <ul>
            {duplicates.map((item) => (
              <Item key={item.externalId} item={item}>
                {item.forceable ? (
                  <div>
                    <Chip
                      selected={forced.includes(item.externalId)}
                      disabled={disabled}
                      onPress={() => onToggle(item.externalId)}
                    >
                      Importar mesmo assim
                    </Chip>
                  </div>
                ) : null}
              </Item>
            ))}
          </ul>
        </Section>
      ) : null}
      {possible.length > 0 ? (
        <Section
          title={
            plural(possible.length, 'possível duplicado', 'possíveis duplicados') + ' (não entram)'
          }
        >
          <ul>
            {possible.map((item) => (
              <Item key={item.externalId} item={item}>
                <p className="fc-text-sub text-fc-text-2 break-words">
                  {item.reason === 'DAY_SUM'
                    ? `Soma de ${item.existing.length} lançamentos do dia: `
                    : 'Mesmo valor no dia: '}
                  {item.existing.map((other) => other.description).join(', ')}
                </p>
                <div>
                  <Chip
                    selected={forced.includes(item.externalId)}
                    disabled={disabled}
                    onPress={() => onToggle(item.externalId)}
                  >
                    Importar mesmo assim
                  </Chip>
                </div>
              </Item>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  )
}
