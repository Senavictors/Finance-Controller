/**
 * Apresentação do transporte (FC2-EX-37): escolha de estado, agrupamento e rótulos. Nenhuma soma:
 * todos os valores vêm prontos de `getTransportOverview`.
 */
import { formatAmountText } from '@/components/fc/lib/amount'
import { HIDDEN_LABEL, speakMasked } from '@/components/fc/privacy/mask'
import type { Purpose, TransportItem, TransportOverview } from '@/server/modules/transport'

/** Igual a `MAX_MARK_ITEMS`; repetido para o cliente não carregar o módulo (há teste). */
export const MAX_BATCH = 100

export const PURPOSE_LABEL: Record<Purpose, string> = { WORK: 'Trabalho', PERSONAL: 'Pessoal' }

export type PurposeChange = { id: string; purpose: Purpose | null }

export type SheetTab = 'pending' | 'all'

export type CardState = 'NO_LIMIT' | 'OVER' | 'NO_RULE' | 'NO_DAYS' | 'NORMAL'

/** Na ordem da especificação; `null` = o cartão não aparece (sem teto e sem gasto). */
export function cardState(overview: TransportOverview): CardState | null {
  if (overview.limitCents === null) {
    return overview.spentCents === 0 && overview.items.length === 0 ? null : 'NO_LIMIT'
  }
  if ((overview.remainingCents ?? 0) < 0) return 'OVER'
  if (!overview.days) return 'NO_RULE'
  if (overview.days.remaining === 0) return 'NO_DAYS'
  return 'NORMAL'
}

/** Itens já vêm do dia mais recente para o mais antigo. */
export function groupByDay(items: readonly TransportItem[]) {
  const days: Array<{ date: string; suggested: Purpose | null; items: TransportItem[] }> = []
  for (const item of items) {
    const last = days.at(-1)
    if (last?.date === item.date) last.items.push(item)
    else days.push({ date: item.date, suggested: item.suggested, items: [item] })
  }
  return days
}

/** Resposta otimista: troca só a finalidade dos itens enviados. */
export function applyChanges(
  items: readonly TransportItem[],
  changes: readonly PurposeChange[],
): TransportItem[] {
  const next = new Map(changes.map((change) => [change.id, change.purpose]))
  return items.map((item) =>
    next.has(item.id) ? { ...item, purpose: next.get(item.id) ?? null } : item,
  )
}

/** Um toque salva; tocar no que já está selecionado limpa. */
export function toggleChange(item: TransportItem, purpose: Purpose): PurposeChange {
  return { id: item.id, purpose: item.purpose === purpose ? null : purpose }
}

export function suggestionChanges(items: readonly TransportItem[]): PurposeChange[] {
  return items
    .flatMap((item) =>
      item.purpose === null && item.suggested !== null
        ? [{ id: item.id, purpose: item.suggested }]
        : [],
    )
    .slice(0, MAX_BATCH)
}

/** Nome do chip para leitor de tela: "Trabalho, Corrida Exemplo, R$ 18,00". */
export function chipName(purpose: Purpose, item: TransportItem, hidden: boolean): string {
  const description = hidden ? speakMasked(item.description) : item.description
  const value = hidden ? HIDDEN_LABEL : formatAmountText(item.netCents)
  return [PURPOSE_LABEL[purpose], description, value].filter(Boolean).join(', ')
}
