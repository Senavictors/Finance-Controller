/** "Vence em breve": atrasados e os próximos 14 dias de `getAvailable().dueItems`. */
import { Sensitive } from '@/components/fc/privacy/sensitive'
import Link from 'next/link'

import { AmountText } from '@/components/fc'
import { Section } from '@/components/insights'
import { daysBetween, type AvailableView, type DueItem } from '@/server/modules/budget'
import { cn } from '@/lib/utils'

import { plural, shortDate } from './format'

export const DUE_SOON_DAYS = 14

/** Atrasados primeiro; dentro de cada grupo vale a ordem por data que a engine já devolve. */
export function dueSoonItems(view: Pick<AvailableView, 'today' | 'dueItems'>): DueItem[] {
  const soon = view.dueItems.filter(
    (item) => item.isOverdue || daysBetween(view.today, item.date) <= DUE_SOON_DAYS,
  )
  return [...soon.filter((item) => item.isOverdue), ...soon.filter((item) => !item.isOverdue)]
}

function whenText(today: string, item: DueItem): string {
  const days = daysBetween(today, item.date)
  if (days < 0) return `atrasado há ${plural(-days, 'dia', 'dias')}`
  const verb = item.kind === 'INFLOW' ? 'entra' : 'vence'
  if (days === 0) return `${verb} hoje`
  return `${verb} em ${plural(days, 'dia', 'dias')}`
}

const ACTION_CLASS =
  'fc-text-label text-fc-iris-hi min-h-fc-touch rounded-fc-sm focus-visible:outline-fc-iris inline-flex items-center outline-none focus-visible:outline-2'

export function DueSoon({ view }: { view: AvailableView }) {
  const items = dueSoonItems(view)

  return (
    <Section title="Vence em breve" href="/lancamentos">
      {items.length === 0 ? (
        <p className="fc-text-sub text-fc-text-2">Nada vence nos próximos {DUE_SOON_DAYS} dias.</p>
      ) : (
        <ul className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1">
          {items.map((item) => (
            <li
              key={`${item.source}:${item.id}`}
              className={cn(
                'rounded-fc-md bg-fc-glass flex w-44 shrink-0 snap-start flex-col gap-1 border p-3',
                item.isOverdue ? 'border-fc-pend/40' : 'border-fc-rim',
              )}
            >
              <span className="fc-text-sub text-fc-text line-clamp-2 break-words">
                <Sensitive>{item.label}</Sensitive>
              </span>
              <AmountText
                cents={item.amountCents}
                tone={item.kind === 'INFLOW' ? 'in' : item.isOverdue ? 'pend' : 'neutral'}
              />
              <span
                className={cn('fc-text-sub', item.isOverdue ? 'text-fc-pend' : 'text-fc-text-2')}
              >
                {whenText(view.today, item)} · {shortDate(item.date)}
              </span>
              {item.source === 'STATEMENT' ? (
                <Link href="/cartoes" className={ACTION_CLASS}>
                  Pagar fatura
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
