/**
 * Resumo do ciclo e peso por mês (FC2-EX-24). Um único cálculo para a tela e a tool: os itens são
 * montados uma vez na janela de 12 meses; o ciclo filtra por data e o peso agrupa por mês. Puro.
 *
 * - `fixas`: séries BILL e SUBSCRIPTION. `parcelasDeCartao`: compras em 2x ou mais.
 *   `emprestimos`: cadastro de dívidas (e séries LOAN_INSTALLMENT sem dívida).
 * - `repasses`: transferência de saída para conta que não é cartão, poupança, investimento nem de
 *   meta, vinda de série TRANSFER ou de previsto. Ficam fora do total e do peso.
 * - Pagamento de fatura nunca entra; o que está na fatura conta só pelo próprio item. O nome
 *   "fatura"/"cartão" não vale contra um gasto categorizado, fora do cartão, ligado à série.
 * - Série de empréstimo sem dívida que coincide com parcela cadastrada conta uma vez (a da dívida),
 *   salvo se a dívida já tem série própria. Cada parcela absorve uma só.
 * - No cartão, "paga" significa fatura quitada.
 */
import { inferNonSpendingKind } from '@/server/modules/imports/domain/file/classify'

import { addDays, diffDays, minIso } from './dates'
import { occurrenceDateOf, seriesOccurrences } from './materialize'
import { isRealMovement } from './series-health'
import { addMonthsToMonth, lastDayOfMonth, monthOf, withinPct } from './recurrence-calendar'
import type {
  RecurrenceAccount,
  RecurrenceLoanInstallment,
  RecurrenceSeries,
  RecurrenceStatement,
  RecurrenceTxn,
} from './recurrence-data'

export const OVERVIEW_MONTHS = 12
const DEFAULT_TOLERANCE = 3
const SIBLING_AMOUNT_PCT = 15
const LOAN_DAY_TOLERANCE = 3
const LOAN_AMOUNT_PCT = 15
/** "Fatura de energia" é conta de consumo, não pagamento de cartão. */
const UTILITY_BILL = /\b(energia|luz|agua|esgoto|gas|internet|telefone|celular|condominio)\b/

export type OverviewGroupKey = 'fixas' | 'parcelasDeCartao' | 'emprestimos' | 'repasses'
export type ItemStatus = 'paga' | 'prevista' | 'atrasada'

export interface OverviewItem {
  /** Único na resposta. */
  id: string
  grupo: OverviewGroupKey
  nome: string
  /** Módulo. */
  valorCents: number
  data: string
  contaId: string | null
  conta: string | null
  situacao: ItemStatus
  serieId: string | null
  transacaoId: string | null
  /** `total` e `mesFinal` podem faltar em empréstimo sem número de parcelas. */
  parcela: { numero: number; total: number | null; mesFinal: string | null } | null
}

export interface OverviewTotals {
  totalCents: number
  pagoCents: number
  faltaCents: number
}

export type OverviewGroup = OverviewTotals & { itens: OverviewItem[] }

export interface MonthlyWeight {
  /** `AAAA-MM`. */
  mes: string
  fixasCents: number
  parcelasCents: number
  emprestimosCents: number
  totalCents: number
}

export interface Ending {
  tipo: 'parcela' | 'emprestimo'
  /** Id da compra no cartão ou do empréstimo. */
  id: string
  nome: string
  mesFinal: string
  liberaPorMesCents: number
  parcelasRestantes: number
}

export interface CycleOverview {
  hoje: string
  ciclo: { inicio: string; fim: string }
  fixas: OverviewGroup
  parcelasDeCartao: OverviewGroup
  emprestimos: OverviewGroup
  repasses: OverviewGroup
  /** fixas + parcelasDeCartao + emprestimos. */
  totalDeGastos: OverviewTotals
  /** Vencidos de antes do ciclo, ainda em aberto. Não entram nos totais acima. */
  atrasadosAnteriores: { totalCents: number; itens: OverviewItem[] }
  pesoPorMes: MonthlyWeight[]
  terminos: Ending[]
}

export interface OverviewInput {
  today: string
  cycle: { start: string; end: string }
  series: readonly RecurrenceSeries[]
  txns: readonly RecurrenceTxn[]
  accounts: readonly RecurrenceAccount[]
  statements: readonly RecurrenceStatement[]
  loanInstallments: readonly RecurrenceLoanInstallment[]
  /** Valor devido hoje (com encargos) por `loanId#numero`. */
  amountDueNow: ReadonlyMap<string, number>
  goalAccountIds: readonly string[]
}

/**
 * A série paga uma fatura de cartão. Primeiro pelo modelo (destino em cartão; lançamento dela é
 * `CARD_PAYMENT` ou tem a outra perna num cartão), depois pelo nome, como reforço. O nome perde
 * para a evidência de conta de consumo: gasto efetivado e categorizado, pago fora do cartão.
 */
function isCardBill(
  series: RecurrenceSeries,
  linked: readonly RecurrenceTxn[],
  cardIds: ReadonlySet<string>,
  seriesById: ReadonlyMap<string, RecurrenceSeries>,
): boolean {
  if (series.toAccountId !== null && cardIds.has(series.toAccountId)) return true
  const paysCard = (t: RecurrenceTxn) =>
    t.kind === 'CARD_PAYMENT' ||
    (t.counterpartAccountId !== null && cardIds.has(t.counterpartAccountId))
  if (linked.some(paysCard)) return true
  // Previsto não prova nada: ele só repete o cadastro.
  const isConsumption = (t: RecurrenceTxn) =>
    t.kind === 'EXPENSE' &&
    t.categoryId !== null &&
    !cardIds.has(t.accountId) &&
    isRealMovement(t, seriesById)
  if (!cardIds.has(series.accountId) && linked.some(isConsumption)) return false
  const plain = series.name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  if (
    inferNonSpendingKind(series.name, false) === 'CARD_PAYMENT' ||
    /\bfatura\b.*\b(cartao|credito)\b/.test(plain)
  ) {
    return true
  }
  // Palavra solta só vale se há cartão e a série não é uma cobrança feita nele.
  return (
    cardIds.size > 0 &&
    !cardIds.has(series.accountId) &&
    /\b(fatura|cartao)\b/.test(plain) &&
    !UTILITY_BILL.test(plain)
  )
}

export function buildCycleOverview(input: OverviewInput): CycleOverview {
  const { today, cycle } = input
  const firstMonth = monthOf(cycle.start)
  const months = Array.from({ length: OVERVIEW_MONTHS }, (_, i) => addMonthsToMonth(firstMonth, i))
  const windowStart = minIso(cycle.start, `${firstMonth}-01`)
  const windowEnd = lastDayOfMonth(months.at(-1)!)
  const accounts = new Map(input.accounts.map((a) => [a.id, a]))
  const statements = new Map(input.statements.map((s) => [s.id, s]))
  const seriesById = new Map(input.series.map((s) => [s.id, s]))
  const goals = new Set(input.goalAccountIds)
  const cardIds = new Set(input.accounts.filter((a) => a.type === 'CREDIT_CARD').map((a) => a.id))

  const statusOf = (
    accountId: string | null,
    date: string,
    txn: RecurrenceTxn | null,
    tolerance = DEFAULT_TOLERANCE,
  ): ItemStatus => {
    const done = txn !== null && isRealOrCharged(txn)
    if (accountId !== null && accounts.get(accountId)?.type === 'CREDIT_CARD') {
      const statement = txn?.statementId ? statements.get(txn.statementId) : undefined
      if (!statement) return !done && diffDays(date, today) > tolerance ? 'atrasada' : 'prevista'
      if (statement.totalCents > 0 && statement.paidCents >= statement.totalCents) return 'paga'
      return statement.dueDate < today ? 'atrasada' : 'prevista'
    }
    if (done) return 'paga'
    return diffDays(date, today) > tolerance ? 'atrasada' : 'prevista'
  }
  // Parcela de cartão promovida por data já está cobrada; previsto de série promovido, não.
  const isRealOrCharged = (txn: RecurrenceTxn) =>
    txn.installment !== null ? txn.status !== 'PLANNED' : isRealMovement(txn, seriesById)

  const item = (
    grupo: OverviewGroupKey,
    fields: Omit<OverviewItem, 'grupo' | 'conta' | 'serieId' | 'parcela'> &
      Partial<Pick<OverviewItem, 'serieId' | 'parcela'>>,
  ): OverviewItem => ({
    grupo,
    serieId: null,
    parcela: null,
    ...fields,
    conta: fields.contaId ? (accounts.get(fields.contaId)?.name ?? null) : null,
  })

  // ---- empréstimos (cadastro de dívidas) ---------------------------------------------
  const loanItems = input.loanInstallments
    .filter((l) => l.status !== 'SKIPPED')
    .map((l) => {
      const open = input.amountDueNow.get(`${l.loanId}#${l.number}`)
      const last = input.loanInstallments
        .filter((other) => other.loanId === l.loanId && other.status !== 'SKIPPED')
        .reduce((max, other) => (other.dueDate > max ? other.dueDate : max), l.dueDate)
      return item('emprestimos', {
        id: `emprestimo:${l.loanId}:${l.number}`,
        nome: l.loanName,
        valorCents:
          l.status === 'PAID' ? (l.paidAmountCents ?? l.amountCents) : (open ?? l.amountCents),
        data: l.dueDate,
        contaId: l.accountId,
        situacao: l.status === 'PAID' ? 'paga' : l.dueDate < today ? 'atrasada' : 'prevista',
        transacaoId: null,
        parcela: { numero: l.number, total: l.count, mesFinal: monthOf(last) },
      })
    })

  // ---- parcelas de cartão --------------------------------------------------------------
  const purchases = new Map<string, RecurrenceTxn[]>()
  for (const txn of input.txns) {
    if (!txn.installment || txn.installment.count <= 1 || txn.amountCents >= 0) continue
    if (txn.refundedCents >= Math.abs(txn.amountCents)) continue
    const list = purchases.get(txn.installment.purchaseId) ?? []
    list.push(txn)
    purchases.set(txn.installment.purchaseId, list)
  }
  const endings: Ending[] = []
  const cardItems: OverviewItem[] = []
  for (const [purchaseId, list] of purchases) {
    list.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    const last = list.at(-1)!
    for (const txn of list) {
      cardItems.push(
        item('parcelasDeCartao', {
          id: `parcela:${txn.id}`,
          nome: txn.installment!.description,
          valorCents: Math.abs(txn.amountCents),
          data: txn.date,
          contaId: txn.accountId,
          situacao: statusOf(txn.accountId, txn.date, txn),
          transacaoId: txn.id,
          parcela: {
            numero: txn.installment!.number,
            total: txn.installment!.count,
            mesFinal: monthOf(last.date),
          },
        }),
      )
    }
    // Falta: não quitada e ainda por lançar, ou lançada do ciclo atual em diante.
    const remaining = list.filter(
      (t) =>
        (t.status === 'PLANNED' || t.date >= cycle.start) &&
        statusOf(t.accountId, t.date, t) !== 'paga',
    )
    if (remaining.length > 0) {
      endings.push({
        tipo: 'parcela',
        id: purchaseId,
        nome: last.installment!.description,
        mesFinal: monthOf(last.date),
        liberaPorMesCents: Math.abs(last.amountCents),
        parcelasRestantes: remaining.length,
      })
    }
  }

  const openLoans = new Map<string, RecurrenceLoanInstallment[]>()
  for (const l of input.loanInstallments) {
    if (l.status !== 'PENDING') continue
    openLoans.set(l.loanId, [...(openLoans.get(l.loanId) ?? []), l])
  }
  for (const [loanId, list] of openLoans) {
    const last = list.reduce((max, l) => (l.dueDate > max.dueDate ? l : max))
    endings.push({
      tipo: 'emprestimo',
      id: loanId,
      nome: last.loanName,
      mesFinal: monthOf(last.dueDate),
      liberaPorMesCents: last.amountCents,
      parcelasRestantes: list.length,
    })
  }

  // ---- séries ------------------------------------------------------------------------
  /** Saídas de cada série (a perna de origem representa a transferência). */
  const bySeries = new Map<string, RecurrenceTxn[]>()
  for (const txn of input.txns) {
    if (!txn.seriesId || txn.amountCents >= 0) continue
    bySeries.set(txn.seriesId, [...(bySeries.get(txn.seriesId) ?? []), txn])
  }

  const isRepasseRoute = (fromId: string, toId: string | null) => {
    if (toId === null) return true
    const type = accounts.get(toId)?.type
    return (
      type !== 'CREDIT_CARD' &&
      type !== 'SAVINGS' &&
      type !== 'INVESTMENT' &&
      !goals.has(toId) &&
      !goals.has(fromId)
    )
  }

  /** Cobranças sem vínculo já usadas como pagamento de uma ocorrência. */
  const consumed = new Set<string>()
  const seriesItems = (series: RecurrenceSeries, grupo: OverviewGroupKey): OverviewItem[] => {
    const tolerance = series.dayTolerance
    const own = bySeries.get(series.id) ?? []
    const occurrence = (t: RecurrenceTxn) => occurrenceDateOf(series.id, t.occurrenceKey) ?? t.date
    const found: OverviewItem[] = []
    for (const txn of own) {
      if (txn.kind === 'CARD_PAYMENT') continue
      // Compra parcelada ligada à série já aparece nas parcelas.
      if ((txn.installment?.count ?? 1) > 1) continue
      // O real fica no ciclo da ocorrência que ele pagou; o previsto, na data dele.
      const date = txn.status === 'PLANNED' ? txn.date : occurrence(txn)
      found.push(
        item(grupo, {
          id: `serie:${series.id}:${txn.id}`,
          nome: series.name,
          valorCents: Math.abs(txn.amountCents),
          data: date,
          contaId: txn.accountId,
          situacao: statusOf(txn.accountId, txn.date, txn, tolerance),
          serieId: series.id,
          transacaoId: txn.id,
        }),
      )
    }
    for (const date of seriesOccurrences(series, windowStart, windowEnd)) {
      const covered = own.some(
        (t) =>
          occurrence(t) === date ||
          (t.occurrenceKey === null && Math.abs(diffDays(date, t.date)) <= tolerance),
      )
      if (covered) continue
      const loose = input.txns.find(
        (t) =>
          t.seriesId === null &&
          !consumed.has(t.id) &&
          (series.kind === 'TRANSFER' ? t.kind === 'TRANSFER' : t.kind === 'EXPENSE') &&
          t.accountId === series.accountId &&
          t.amountCents < 0 &&
          t.status !== 'PLANNED' &&
          (t.installment?.count ?? 1) === 1 &&
          Math.abs(diffDays(date, t.date)) <= tolerance &&
          withinPct(t.amountCents, series.amountCents, series.amountTolerancePct),
      )
      if (loose) consumed.add(loose.id)
      // Já materializada e sem lançamento: o dono apagou aquela ocorrência.
      if (!loose && series.materializedUntil !== null && date <= series.materializedUntil) continue
      found.push(
        item(grupo, {
          id: `serie:${series.id}:${date}`,
          nome: series.name,
          valorCents: Math.abs(loose?.amountCents ?? series.amountCents),
          data: date,
          contaId: series.accountId,
          situacao: statusOf(series.accountId, date, loose ?? null, tolerance),
          serieId: series.id,
          transacaoId: loose?.id ?? null,
        }),
      )
    }
    return found
  }

  const fixedItems: OverviewItem[] = []
  const repasseItems: OverviewItem[] = []
  const standaloneLoanItems: OverviewItem[] = []
  for (const series of input.series) {
    if (!series.isActive || series.amountCents >= 0 || series.loanId) continue
    if (series.kind === 'BILL' || series.kind === 'SUBSCRIPTION') {
      if (!isCardBill(series, bySeries.get(series.id) ?? [], cardIds, seriesById)) {
        fixedItems.push(...seriesItems(series, 'fixas'))
      }
    } else if (series.kind === 'TRANSFER') {
      if (isRepasseRoute(series.accountId, series.toAccountId)) {
        repasseItems.push(...seriesItems(series, 'repasses'))
      }
    } else if (series.kind === 'LOAN_INSTALLMENT') {
      standaloneLoanItems.push(...seriesItems(series, 'emprestimos'))
    }
  }

  // Cada parcela cadastrada absorve no máximo uma ocorrência de série, a mais parecida. Vale o
  // valor original ou o devido hoje (atraso com encargos).
  const baseAmount = new Map(
    input.loanInstallments.map((l) => [`emprestimo:${l.loanId}:${l.number}`, l.amountCents]),
  )
  // Dívida com série própria já tem a sua: não absorve a de outro empréstimo.
  const loansWithSeries = new Set(
    input.series.flatMap((s) => (s.isActive && s.loanId ? [`emprestimo:${s.loanId}`] : [])),
  )
  const hasOwnSeries = (loan: OverviewItem) =>
    loansWithSeries.has(loan.id.slice(0, loan.id.lastIndexOf(':')))
  const sameInstallment = standaloneLoanItems
    .flatMap((candidate) =>
      loanItems
        .filter(
          (loan) =>
            !hasOwnSeries(loan) &&
            (loan.contaId === null || loan.contaId === candidate.contaId) &&
            Math.abs(diffDays(loan.data, candidate.data)) <= LOAN_DAY_TOLERANCE &&
            [loan.valorCents, baseAmount.get(loan.id)!].some((cents) =>
              withinPct(candidate.valorCents, cents, LOAN_AMOUNT_PCT),
            ),
        )
        .map((loan) => ({
          candidate,
          loan,
          days: Math.abs(diffDays(loan.data, candidate.data)),
          gap: Math.abs(loan.valorCents - candidate.valorCents),
        })),
    )
    .sort((a, b) => a.days - b.days || a.gap - b.gap || a.loan.id.localeCompare(b.loan.id))
  const duplicated = new Set<OverviewItem>()
  const absorbing = new Set<OverviewItem>()
  for (const { candidate, loan } of sameInstallment) {
    if (duplicated.has(candidate) || absorbing.has(loan)) continue
    duplicated.add(candidate)
    absorbing.add(loan)
  }

  // ---- repasses avulsos ----------------------------------------------------------------
  const transferSeries = input.series.filter((s) => s.kind === 'TRANSFER')
  const transferOut = input.txns.filter(
    (t) =>
      t.kind === 'TRANSFER' &&
      t.amountCents < 0 &&
      !t.goalContribution &&
      !t.tags.some((tag) => tag.startsWith('meta:')) &&
      isRepasseRoute(t.accountId, t.counterpartAccountId),
  )
  const sameRoute = (t: RecurrenceTxn, from: string, to: string | null, cents: number) =>
    t.accountId === from &&
    t.counterpartAccountId === to &&
    withinPct(t.amountCents, cents, SIBLING_AMOUNT_PCT)
  for (const txn of transferOut) {
    const own = txn.seriesId === null ? undefined : seriesById.get(txn.seriesId)
    // A série ativa já montou o item; o avulso usado por ela também.
    if ((own?.kind === 'TRANSFER' && own.isActive) || consumed.has(txn.id)) continue
    // Efetivado só é repasse se repete o caminho e o valor de um previsto ou de uma série.
    const isRepasse =
      txn.status === 'PLANNED' ||
      transferOut.some(
        (other) =>
          other.status === 'PLANNED' &&
          sameRoute(other, txn.accountId, txn.counterpartAccountId, txn.amountCents),
      ) ||
      transferSeries.some(
        (s) => s.isActive && sameRoute(txn, s.accountId, s.toAccountId, Math.abs(s.amountCents)),
      )
    if (!isRepasse) continue
    repasseItems.push(
      item('repasses', {
        id: `repasse:${txn.id}`,
        nome: txn.description,
        valorCents: Math.abs(txn.amountCents),
        data: txn.date,
        contaId: txn.accountId,
        situacao: statusOf(txn.accountId, txn.date, txn),
        transacaoId: txn.id,
      }),
    )
  }

  // ---- composição ----------------------------------------------------------------------
  const sorted = (items: OverviewItem[]) =>
    items.sort((a, b) => a.data.localeCompare(b.data) || a.id.localeCompare(b.id))
  const totalsOf = (items: readonly OverviewItem[]): OverviewTotals => {
    const totalCents = items.reduce((sum, i) => sum + i.valorCents, 0)
    const pagoCents = items.reduce((sum, i) => sum + (i.situacao === 'paga' ? i.valorCents : 0), 0)
    return { totalCents, pagoCents, faltaCents: totalCents - pagoCents }
  }
  const all = [
    ...fixedItems,
    ...cardItems,
    ...loanItems,
    ...standaloneLoanItems.filter((i) => !duplicated.has(i)),
    ...repasseItems,
  ]
  const inCycle = (grupo: OverviewGroupKey): OverviewGroup => {
    const itens = sorted(
      all.filter((i) => i.grupo === grupo && i.data >= cycle.start && i.data <= cycle.end),
    )
    return { ...totalsOf(itens), itens }
  }
  const fixas = inCycle('fixas')
  const parcelasDeCartao = inCycle('parcelasDeCartao')
  const emprestimos = inCycle('emprestimos')
  const repasses = inCycle('repasses')

  // Antes do ciclo: o que as séries e repasses deixaram previsto e as parcelas em aberto.
  const older = sorted(
    all.filter(
      (i) =>
        i.data < cycle.start &&
        i.situacao === 'atrasada' &&
        i.grupo !== 'repasses' &&
        // No cartão a pendência é da fatura, que a tela de cartões já mostra.
        accounts.get(i.contaId ?? '')?.type !== 'CREDIT_CARD' &&
        i.data >= addDays(cycle.start, -400),
    ),
  )

  const weight = (mes: string, grupo: OverviewGroupKey) =>
    all.reduce(
      (sum, i) => sum + (i.grupo === grupo && monthOf(i.data) === mes ? i.valorCents : 0),
      0,
    )

  return {
    hoje: today,
    ciclo: { inicio: cycle.start, fim: cycle.end },
    fixas,
    parcelasDeCartao,
    emprestimos,
    repasses,
    totalDeGastos: totalsOf([...fixas.itens, ...parcelasDeCartao.itens, ...emprestimos.itens]),
    atrasadosAnteriores: { totalCents: totalsOf(older).totalCents, itens: older },
    pesoPorMes: months.map((mes) => {
      const fixasCents = weight(mes, 'fixas')
      const parcelasCents = weight(mes, 'parcelasDeCartao')
      const emprestimosCents = weight(mes, 'emprestimos')
      return {
        mes,
        fixasCents,
        parcelasCents,
        emprestimosCents,
        totalCents: fixasCents + parcelasCents + emprestimosCents,
      }
    }),
    terminos: endings.sort(
      (a, b) => a.mesFinal.localeCompare(b.mesFinal) || a.id.localeCompare(b.id),
    ),
  }
}
