/** Rótulos e datas da tela de recorrências (sem cálculo financeiro). */
import { shortDay } from '@/lib/period'
import type { HealthStatus, ItemStatus, OverviewGroupKey } from '@/server/modules/recurring'
import type { MatchedCommitment } from '@/server/modules/recurring'

export const GROUPS: { key: OverviewGroupKey; label: string }[] = [
  { key: 'fixas', label: 'Fixas' },
  { key: 'parcelasDeCartao', label: 'Parcelas de cartão' },
  { key: 'emprestimos', label: 'Empréstimos' },
  { key: 'repasses', label: 'Repasses' },
]

export const STATUS: Record<ItemStatus, { label: string; className: string }> = {
  paga: { label: 'Paga', className: 'border-fc-in/40 text-fc-in' },
  prevista: { label: 'Prevista', className: 'border-fc-rim text-fc-text-2' },
  atrasada: { label: 'Atrasada', className: 'border-fc-pend/40 text-fc-pend' },
}

export const HEALTH: Record<
  Exclude<HealthStatus, 'em-dia'>,
  { label: string; className: string }
> = {
  parou: { label: 'Parou', className: 'border-fc-out/40 text-fc-out' },
  'sem-dados': { label: 'Sem dados', className: 'border-fc-info/40 text-fc-info' },
  'mudou-de-valor': { label: 'Mudou de valor', className: 'border-fc-pend/40 text-fc-pend' },
}

export const KNOWN_REASON: Record<MatchedCommitment['motivo'], string> = {
  serie: 'recorrência',
  divida: 'dívida',
  'parcela-de-cartao': 'parcela de cartão',
  previsto: 'previsto',
}

/** `todo dia 10` ou, nas anuais, `todo ano em 10 mar`. */
export function frequencyLabel(item: {
  periodicidade: 'mensal' | 'anual'
  diaTipico: number
  mesAnual: number | null
}): string {
  if (item.periodicidade === 'mensal' || item.mesAnual === null) {
    return `Mensal, todo dia ${item.diaTipico}`
  }
  const month = String(item.mesAnual).padStart(2, '0')
  const day = String(item.diaTipico).padStart(2, '0')
  // Ano bissexto como base: 29/02 continua válido.
  return `Anual, em ${shortDay(`2028-${month}-${day}`)}`
}
