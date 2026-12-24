import { Money } from '@/components/fc/privacy/sensitive'
import * as React from 'react'

import { Banner } from '@/components/fc'
import type { CapturePreview } from '@/server/modules/capture/domain/preview'

import { shortDate } from './capture-state'

function dueText(days: number): string {
  if (days === 0) return 'vence hoje'
  const unit = Math.abs(days) === 1 ? 'dia' : 'dias'
  return days > 0 ? `vence em ${days} ${unit}` : `venceu há ${-days} ${unit}`
}

export type StatementHintProps = {
  preview: CapturePreview | null
  /** Cartão sem limite, fechamento ou vencimento. */
  cardNotConfigured: boolean
}

/** Fatura de destino e efeito no caixa: tudo vem pronto do servidor, nada é calculado aqui. */
export function StatementHint({ preview, cardNotConfigured }: StatementHintProps) {
  if (cardNotConfigured || preview?.cardNotConfigured) {
    return (
      <Banner tone="pend" title="Configure fechamento e vencimento do cartão em Mais > Contas" />
    )
  }
  if (!preview?.statement) return null

  const { statement, schedule } = preview
  return (
    <div data-slot="statement-hint" aria-live="polite" className="flex flex-col gap-1">
      {schedule.length > 1 ? (
        <p className="fc-text-label text-fc-text">
          {schedule.length}x de <Money cents={schedule[0]!.amountCents} />
        </p>
      ) : null}
      <p className="fc-text-sub text-fc-text-2">
        Entra na fatura de {shortDate(statement.dueDate)} · {dueText(statement.daysUntilDue)}
      </p>
      <p className="fc-text-sub text-fc-text-2">
        {preview.impactsCycleCash ? 'Pesa no caixa deste ciclo' : 'Não pesa no caixa deste ciclo'}
      </p>
    </div>
  )
}
