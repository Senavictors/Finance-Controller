/**
 * Situação de cada recorrência ativa (FC2-EX-24): em dia, parou, sem dados ou mudou de valor. Só
 * leitura: nada é alterado. Puro.
 *
 * - A ocorrência avaliada é a última com `data + tolerância < hoje`; anuais seguem a RRULE.
 * - Casada: lançamento real ligado à série (previsto promovido sem cobrança não conta) ou, sem
 *   vínculo, cobrança da mesma conta perto do dia com o mesmo valor ou o mesmo favorecido.
 * - `sem-dados`: a conta não tem lançamento de extrato (importado) com data >= data prevista +
 *   tolerância. Lançamento manual não prova que o extrato chegou.
 */
import { requestAlias } from '@/server/modules/ledger'

import { addDays, diffDays, maxIso } from './dates'
import { payeeKey } from './detect-recurrences'
import { periodicityOf } from './known-commitments'
import { merchantSimilarity } from './match-planned'
import { occurrenceDateOf, seriesOccurrences } from './materialize'
import { withinPct } from './recurrence-calendar'
import type { RecurrenceSeries, RecurrenceTxn } from './recurrence-data'

export type HealthStatus = 'em-dia' | 'parou' | 'sem-dados' | 'mudou-de-valor'

export interface SeriesHealth {
  serieId: string
  nome: string
  tipo: RecurrenceSeries['kind']
  contaId: string
  periodicidade: 'mensal' | 'anual' | 'outra'
  situacao: HealthStatus
  /** Módulo do valor cadastrado. */
  valorCadastradoCents: number
  /** Última data que já deveria ter sido cobrada (com a tolerância vencida). */
  dataPrevista: string | null
  ultimaOcorrencia: { transacaoId: string; data: string; valorCents: number } | null
  /** Só em `mudou-de-valor`. Nada é alterado sem o dono aprovar. */
  mudanca: { antigoCents: number; novoCents: number } | null
  /** Até onde há lançamento de extrato na conta. */
  dadosAte: string | null
}

/** Lançamento que representa movimento de verdade (não é previsto nem promoção por data). */
export function isRealMovement(
  txn: RecurrenceTxn,
  series: ReadonlyMap<string, RecurrenceSeries>,
): boolean {
  if (txn.status === 'PLANNED') return false
  // Parcela futura gerada pela compra: não prova que o extrato chegou.
  if (txn.installment && txn.installment.number > 1 && txn.importHash === null) return false
  if (txn.source !== 'RECURRING' || txn.importHash !== null || txn.seriesId === null) return true
  if (txn.occurrenceKey?.startsWith(`${txn.seriesId}:`) !== true) return true
  if (txn.status === 'PENDING') return false
  if (txn.status !== 'CLEARED' || txn.userLocked.amount || txn.userLocked.date) return true
  if (series.get(txn.seriesId)?.autoConfirm && !Object.values(txn.userLocked).some(Boolean)) {
    return false
  }
  return txn.statementId === null && txn.kind !== 'CARD_PAYMENT'
}

/**
 * Veio de importação ou Open Finance, ou foi casado com uma linha importada (`importHash`; o
 * `alias:` é só a chave de um pedido manual ou do bot absorvido por um previsto).
 */
function isFromStatement(txn: RecurrenceTxn): boolean {
  if (txn.source === 'IMPORT' || txn.source === 'OPEN_FINANCE') return true
  return txn.importHash !== null && !txn.importHash.startsWith(requestAlias(''))
}

const textOf = (txn: RecurrenceTxn) => txn.rawDescription?.trim() || txn.description

export function seriesHealth(input: {
  today: string
  series: readonly RecurrenceSeries[]
  txns: readonly RecurrenceTxn[]
}): SeriesHealth[] {
  const { today } = input
  const byId = new Map(input.series.map((s) => [s.id, s]))
  const real = input.txns
    .filter((t) => t.date <= today && isRealMovement(t, byId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  const coverage = new Map(real.filter(isFromStatement).map((t) => [t.accountId, t.date]))
  const taken = new Set<string>()

  return input.series
    .filter((s) => s.isActive)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((series): SeriesHealth => {
      const periodicidade = periodicityOf(series.rrule)
      const tolerance = series.dayTolerance
      const from = maxIso(series.dtstart, addDays(today, periodicidade === 'mensal' ? -430 : -1110))
      const due = seriesOccurrences(series, from, addDays(today, -(tolerance + 1))).at(-1) ?? null
      const sameSide = (t: RecurrenceTxn) =>
        t.accountId === series.accountId &&
        t.kind !== 'ADJUSTMENT' &&
        Math.sign(t.amountCents) === Math.sign(series.amountCents)

      const linked = real.filter((t) => t.seriesId === series.id && sameSide(t))
      const payees = new Set(linked.map((t) => payeeKey(textOf(t))).filter(Boolean))
      const near = (t: RecurrenceTxn, date: string) => {
        const occurrence = occurrenceDateOf(series.id, t.occurrenceKey) ?? t.date
        return occurrence === date || Math.abs(diffDays(date, t.date)) <= tolerance
      }

      let matched = [...linked]
      if (due && !linked.some((t) => near(t, due) || t.date > due)) {
        const loose = real.filter(
          (t) =>
            t.seriesId === null &&
            !taken.has(t.id) &&
            sameSide(t) &&
            near(t, due) &&
            // Conta e assinatura só se pagam com gasto, nunca com fatura ou transferência.
            (!['BILL', 'SUBSCRIPTION'].includes(series.kind) ||
              ['EXPENSE', 'FEE'].includes(t.kind)),
        )
        const found =
          loose.find((t) =>
            withinPct(t.amountCents, series.amountCents, series.amountTolerancePct),
          ) ??
          loose.find(
            (t) =>
              (series.merchantId !== null && t.merchantId === series.merchantId) ||
              payees.has(payeeKey(textOf(t))) ||
              merchantSimilarity(textOf(t), series.name) >= 0.5,
          )
        if (found) {
          taken.add(found.id)
          matched = [...matched, found].sort((a, b) => a.date.localeCompare(b.date))
        }
      }

      const last = matched.at(-1) ?? null
      const expected = Math.abs(series.amountCents)
      const covered = coverage.get(series.accountId) ?? null
      const paid = !due || matched.some((t) => near(t, due) || t.date > due)
      const situacao: HealthStatus = !paid
        ? covered !== null && covered >= addDays(due!, tolerance)
          ? 'parou'
          : 'sem-dados'
        : last && !withinPct(last.amountCents, expected, series.amountTolerancePct)
          ? 'mudou-de-valor'
          : 'em-dia'

      return {
        serieId: series.id,
        nome: series.name,
        tipo: series.kind,
        contaId: series.accountId,
        periodicidade,
        situacao,
        valorCadastradoCents: expected,
        dataPrevista: due,
        ultimaOcorrencia: last
          ? { transacaoId: last.id, data: last.date, valorCents: Math.abs(last.amountCents) }
          : null,
        mudanca:
          situacao === 'mudou-de-valor'
            ? { antigoCents: expected, novoCents: Math.abs(last!.amountCents) }
            : null,
        dadosAte: covered,
      }
    })
}
