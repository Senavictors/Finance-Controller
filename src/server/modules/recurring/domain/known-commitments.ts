/**
 * "Sem repetir" (FC2-EX-24): tira das sugestões o que já é recorrência ativa, parcela de dívida,
 * parcela de cartão ou previsto. O nome cadastrado pode ser outro: compara conta, valor (até 15%)
 * e dia (até 3, com virada de mês). Cada cadastro cobre no máximo uma sugestão. Puro.
 */
import { addDays, maxIso } from './dates'
import {
  SUGGESTION_AMOUNT_TOLERANCE_PCT,
  SUGGESTION_DAY_TOLERANCE,
  payeeKey,
  type RecurrenceSuggestion,
} from './detect-recurrences'
import { seriesOccurrences } from './materialize'
import { dayOfMonthDistance, withinPct } from './recurrence-calendar'
import type { RecurrenceLoanInstallment, RecurrenceSeries, RecurrenceTxn } from './recurrence-data'
import { parseRRule } from './rrule'

export type KnownReason = 'serie' | 'divida' | 'parcela-de-cartao' | 'previsto'

export interface KnownCommitment {
  motivo: KnownReason
  id: string
  nome: string
  /** `null`: empréstimo sem conta de débito, vale para qualquer conta. */
  accountId: string | null
  amountCents: number
  days: number[]
  /** Meses (1 a 12) das anuais e avulsos; vazio nos mensais. */
  months: number[]
  /** `avulso` (previsto sem série) cobre sugestão mensal ou anual. */
  cadence: 'mensal' | 'anual' | 'avulso'
}

export interface MatchedCommitment {
  motivo: KnownReason
  id: string
  nome: string
}

const dayOf = (iso: string) => Number(iso.slice(8, 10))
const monthNumber = (iso: string) => Number(iso.slice(5, 7))

export function periodicityOf(rrule: string): 'mensal' | 'anual' | 'outra' {
  const { freq, interval } = parseRRule(rrule)
  if (freq === 'YEARLY' || (freq === 'MONTHLY' && interval === 12)) return 'anual'
  return freq === 'MONTHLY' && interval === 1 ? 'mensal' : 'outra'
}

export function buildKnownCommitments(input: {
  today: string
  series: readonly RecurrenceSeries[]
  txns: readonly RecurrenceTxn[]
  loanInstallments: readonly RecurrenceLoanInstallment[]
}): KnownCommitment[] {
  const { today } = input
  const recent = addDays(today, -62)
  const known = new Map<string, KnownCommitment>()

  for (const series of input.series) {
    // Série de empréstimo: quem vale é o cadastro da dívida.
    if (!series.isActive || series.loanId || series.amountCents > 0) continue
    const dates = seriesOccurrences(
      series,
      maxIso(series.dtstart, recent),
      addDays(maxIso(series.dtstart, today), 400),
    )
    const annual = periodicityOf(series.rrule) === 'anual'
    known.set(`serie:${series.id}`, {
      motivo: 'serie',
      id: series.id,
      nome: series.name,
      accountId: series.accountId,
      amountCents: Math.abs(series.amountCents),
      days: [...new Set(dates.map(dayOf))],
      months: annual ? [...new Set(dates.map(monthNumber))] : [],
      cadence: annual ? 'anual' : 'mensal',
    })
  }

  for (const item of input.loanInstallments) {
    if (item.status === 'SKIPPED' || item.dueDate < recent) continue
    const id = `divida:${item.loanId}`
    if (known.has(id)) continue
    known.set(id, {
      motivo: 'divida',
      id: item.loanId,
      nome: item.loanName,
      accountId: item.accountId,
      amountCents: item.amountCents,
      days: [dayOf(item.dueDate)],
      months: [],
      cadence: 'mensal',
    })
  }

  for (const txn of input.txns) {
    const installment = txn.installment && txn.installment.count > 1 ? txn.installment : null
    if (installment) {
      const id = `parcela:${installment.purchaseId}`
      if (txn.date < recent || known.has(id)) continue
      known.set(id, {
        motivo: 'parcela-de-cartao',
        id: installment.purchaseId,
        nome: installment.description,
        accountId: txn.accountId,
        amountCents: Math.abs(txn.amountCents),
        days: [dayOf(txn.date)],
        months: [],
        cadence: 'mensal',
      })
      continue
    }
    if (txn.status !== 'PLANNED' || txn.amountCents >= 0 || txn.seriesId !== null) continue
    if (txn.date < addDays(today, -45) || txn.date > addDays(today, 396)) continue
    // Previsto distante só cobre sugestão anual do mesmo mês.
    const near = txn.date <= addDays(today, 62)
    const amount = Math.abs(txn.amountCents)
    const id = `previsto:${txn.accountId}:${amount}:${dayOf(txn.date)}:${near ? '' : monthNumber(txn.date)}`
    const current = known.get(id)
    if (current) {
      current.months = [...new Set([...current.months, monthNumber(txn.date)])]
      continue
    }
    known.set(id, {
      motivo: 'previsto',
      id: txn.id,
      nome: txn.description,
      accountId: txn.accountId,
      amountCents: amount,
      days: [dayOf(txn.date)],
      months: [monthNumber(txn.date)],
      cadence: near ? 'avulso' : 'anual',
    })
  }

  return [...known.values()]
}

function covers(item: KnownCommitment, suggestion: RecurrenceSuggestion): boolean {
  if (item.accountId !== null && item.accountId !== suggestion.contaId) return false
  if (
    !withinPct(suggestion.valorTipicoCents, item.amountCents, SUGGESTION_AMOUNT_TOLERANCE_PCT) ||
    !item.days.some(
      (day) => dayOfMonthDistance(day, suggestion.diaTipico) <= SUGGESTION_DAY_TOLERANCE,
    )
  ) {
    return false
  }
  if (suggestion.periodicidade === 'mensal') return item.cadence !== 'anual'
  return (
    item.cadence !== 'mensal' &&
    item.months.some((month) => {
      const distance = Math.abs(month - suggestion.mesAnual!)
      return Math.min(distance, 12 - distance) <= 1
    })
  )
}

export function splitByKnown(
  suggestions: readonly RecurrenceSuggestion[],
  known: readonly KnownCommitment[],
): {
  sugestoes: RecurrenceSuggestion[]
  jaCadastradas: Array<RecurrenceSuggestion & { casouCom: MatchedCommitment }>
} {
  const used = new Set<KnownCommitment>()
  const matched = new Map<string, MatchedCommitment>()
  const take = (suggestion: RecurrenceSuggestion, item: KnownCommitment) => {
    used.add(item)
    matched.set(suggestion.chave, { motivo: item.motivo, id: item.id, nome: item.nome })
  }

  // 1) Vínculo gravado nas próprias cobranças decide antes de qualquer comparação.
  for (const suggestion of suggestions) {
    const { seriesIds, emprestimo, parcelaDeCartao } = suggestion.vinculos
    const series = known.find((k) => k.motivo === 'serie' && seriesIds.includes(k.id))
    if (series) take(suggestion, series)
    else if (emprestimo || parcelaDeCartao) {
      const motivo: KnownReason = emprestimo ? 'divida' : 'parcela-de-cartao'
      const item = known.find((k) => k.motivo === motivo && !used.has(k) && covers(k, suggestion))
      if (item) take(suggestion, item)
      else {
        matched.set(suggestion.chave, {
          motivo,
          id: suggestion.ocorrencias.at(-1)!.id,
          nome: suggestion.nome,
        })
      }
    }
  }

  // 2) Conta, valor e dia; nomes parecidos desempatam.
  const order: KnownReason[] = ['serie', 'divida', 'parcela-de-cartao', 'previsto']
  const pairs = suggestions.flatMap((suggestion) =>
    known
      .filter((item) => covers(item, suggestion))
      .map((item) => ({
        suggestion,
        item,
        sameName: payeeKey(item.nome) === payeeKey(suggestion.nome) ? 0 : 1,
        gap: Math.abs(item.amountCents - suggestion.valorTipicoCents),
      })),
  )
  pairs.sort(
    (a, b) =>
      a.sameName - b.sameName ||
      a.gap - b.gap ||
      order.indexOf(a.item.motivo) - order.indexOf(b.item.motivo),
  )
  for (const { suggestion, item } of pairs) {
    if (!matched.has(suggestion.chave) && !used.has(item)) take(suggestion, item)
  }

  return {
    sugestoes: suggestions.filter((s) => !matched.has(s.chave)),
    jaCadastradas: suggestions.flatMap((s) => {
      const casouCom = matched.get(s.chave)
      return casouCom ? [{ ...s, casouCom }] : []
    }),
  }
}
