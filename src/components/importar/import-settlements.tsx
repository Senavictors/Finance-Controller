import { AmountText, GlassCard } from '@/components/fc'

import type { ImportResult } from './api-types'
import { formatDay, plural } from './import-messages'

interface Line {
  key: string
  text: string
  date: string
  cents: number
}

function Section({ title, lines }: { title: string; lines: Line[] }) {
  if (lines.length === 0) return null
  return (
    <GlassCard padding="sm">
      <details>
        <summary className="fc-text-label text-fc-text min-h-fc-touch flex cursor-pointer items-center">
          {title}
        </summary>
        <ul>
          {lines.map((line) => (
            <li
              key={line.key}
              className="border-fc-divider flex min-w-0 items-start justify-between gap-3 border-t py-3"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <p className="fc-text-body text-fc-text break-words">{line.text}</p>
                <p className="fc-text-sub text-fc-text-2">{formatDay(line.date)}</p>
              </div>
              <AmountText cents={line.cents} tone="neutral" />
            </li>
          ))}
        </ul>
      </details>
    </GlassCard>
  )
}

/** O que o arquivo tem além de gasto e renda: transferências e pagamentos de fatura. */
export function ImportSettlements({ preview }: { preview: ImportResult }) {
  const transfers = (preview.recognizedTransfers ?? []).map((item) => ({
    key: item.externalId,
    text: `${item.from.accountName} para ${item.to.accountName}`,
    date: item.from.date,
    cents: item.amountCents,
  }))
  const paid = (preview.recognizedCardPayments ?? []).map((item) => ({
    key: item.externalId,
    text: item.card ? `${item.description} (${item.card})` : item.description,
    date: item.date,
    cents: item.amountCents,
  }))
  const pending = (preview.pendingCardPayments ?? []).map((item) => ({
    key: item.externalId,
    text: item.description,
    date: item.date,
    cents: item.amountCents,
  }))
  return (
    <>
      <Section
        title={plural(
          transfers.length,
          'transferência entre contas',
          'transferências entre contas',
        )}
        lines={transfers}
      />
      <Section
        title={plural(paid.length, 'pagamento de fatura', 'pagamentos de fatura')}
        lines={paid}
      />
      <Section
        title={
          plural(pending.length, 'pagamento pendente', 'pagamentos pendentes') +
          ' (não entram; pague a fatura no cartão)'
        }
        lines={pending}
      />
    </>
  )
}
