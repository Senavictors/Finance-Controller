import { Sensitive } from '@/components/fc/privacy/sensitive'
import { AmountText } from '@/components/fc'
import type { DueItem } from '@/server/modules/budget'
import { cn } from '@/lib/utils'

import { shortDate } from './format'

/** Linha de um vencimento na lista do modo Aperto. */
export function DueRow({ item }: { item: DueItem }) {
  return (
    <li className="border-fc-divider flex min-h-11 items-center justify-between gap-3 border-b py-2 last:border-b-0">
      <span className="flex min-w-0 flex-col">
        <span className="fc-text-body text-fc-text truncate">
          <Sensitive>{item.label}</Sensitive>
        </span>
        <span className={cn('fc-text-sub', item.isOverdue ? 'text-fc-pend' : 'text-fc-text-2')}>
          {item.isOverdue ? 'atrasado desde' : 'vence'} {shortDate(item.date)}
        </span>
      </span>
      <AmountText cents={item.amountCents} tone={item.isOverdue ? 'pend' : 'neutral'} />
    </li>
  )
}
