import { Undo2 } from 'lucide-react'

export type RefundTagLabel = 'Estorno' | 'Reembolso' | 'Estornado' | 'Estornado em parte'

/**
 * Selo de estorno (FC2-EX-22): texto e ícone de devolução, em `--fc-info`, para não se confundir
 * com renda nem com gasto. Só informa; não é alvo de toque.
 */
export function RefundTag({ label }: { label: RefundTagLabel }) {
  return (
    <span
      data-slot="refund-tag"
      className="fc-text-caption border-fc-info/40 bg-fc-glass text-fc-info rounded-fc-pill inline-flex shrink-0 items-center gap-1 border px-2 py-0.5 whitespace-nowrap"
    >
      <Undo2 aria-hidden="true" className="size-3 shrink-0" />
      {label}
    </span>
  )
}
