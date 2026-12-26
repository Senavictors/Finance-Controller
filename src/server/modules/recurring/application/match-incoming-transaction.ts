import {
  asPeriodRoutine,
  isRequestKey,
  requestAlias,
  type LedgerTxn,
  type LedgerUnitOfWork,
} from '@/server/modules/ledger'
import { addDays, fromIsoDate, toIsoDate } from '../domain/dates'
import {
  DEFAULT_AMOUNT_TOLERANCE_PCT,
  matchPlanned,
  type MatchCandidate,
  type MatchDecision,
  type ScoredCandidate,
} from '../domain/match-planned'
import { DEFAULT_DAY_TOLERANCE } from '../domain/outstanding'
import { MAX_DAY_TOLERANCE } from '../domain/series'
import { applyMatchInUow, hasDependents, legsOf } from './apply-match'
import type { RecurringDeps, SeriesRecord } from './ports'
import { isAwaitingRealCharge, isOriginLeg, listAll, lockPlanned, requireTxn } from './shared'

export interface MatchCandidateView extends ScoredCandidate {
  name: string
  date: string
  /** Centavos, assinado. */
  amount: number
  seriesId: string | null
}

export interface MatchIncomingResult {
  status: MatchDecision['status']
  /**
   * Lançamento que passa a representar o movimento real: o previsto (`applied`), o recriado para
   * revisão (`AMBIGUOUS`) ou o próprio. Use este id depois da chamada.
   */
  transactionId: string
  originalTransactionId: string
  plannedId: string | null
  /** `true` quando o previsto absorveu o lançamento. */
  applied: boolean
  /** `true` quando o lançamento ficou `NEEDS_REVIEW`. */
  reviewMarked: boolean
  candidates: MatchCandidateView[]
  /** Motivo quando nada foi feito. */
  reason: 'NOT_ELIGIBLE' | 'HAS_DEPENDENTS' | null
}

function isEligible(txn: LedgerTxn): boolean {
  return (
    (txn.status === 'CLEARED' || txn.status === 'PENDING') &&
    txn.seriesId === null &&
    (txn.occurrenceKey === null || isRequestKey(txn.occurrenceKey)) &&
    txn.kind !== 'ADJUSTMENT'
  )
}

async function loadCandidates(
  deps: RecurringDeps,
  uow: LedgerUnitOfWork,
  incoming: LedgerTxn,
): Promise<Array<MatchCandidate & { seriesId: string | null }>> {
  const day = toIsoDate(incoming.date)
  const around = (status: 'PLANNED' | 'PENDING' | 'CLEARED') =>
    listAll((input) => uow.listTransactions(input), {
      accountId: incoming.accountId,
      status,
      from: fromIsoDate(addDays(day, -MAX_DAY_TOLERANCE)),
      to: fromIsoDate(addDays(day, MAX_DAY_TOLERANCE)),
    })
  const planned = (await around('PLANNED')).filter(isOriginLeg)
  // Fora de `PLANNED` só ocorrência de série: promovida por data ou confirmada sozinha.
  const promoted = [...(await around('PENDING')), ...(await around('CLEARED'))].filter(
    (t) => t.seriesId !== null && isOriginLeg(t),
  )
  // Sem série e com vínculo (parcela de cartão/empréstimo) não é previsto casável: casar
  // engoliria uma despesa real dentro da parcela de outra compra.
  const linked = await Promise.all(
    planned.map((t) => t.seriesId === null && deps.repo.hasDependents([t.id], uow.tx)),
  )
  const ids = [
    ...new Set([...planned, ...promoted].flatMap((t) => (t.seriesId ? [t.seriesId] : []))),
  ]
  const series = new Map<string, SeriesRecord>(
    (await deps.repo.findSeriesByIds(uow.ctx.userId, ids, uow.tx)).map((s) => [s.id, s]),
  )

  // A data chegou (ou o `autoConfirm` efetivou), mas o movimento real ainda não.
  const matchable = [
    ...planned.filter((_, i) => !linked[i]),
    ...promoted.filter((t) => isAwaitingRealCharge(t, series.get(t.seriesId!))),
  ]

  return Promise.all(
    matchable.map(async (t) => {
      const own = t.seriesId ? series.get(t.seriesId) : undefined
      const legs = await legsOf(uow, t)
      return {
        id: t.id,
        userId: t.userId,
        accountId: t.accountId,
        toAccountId: legs[1]?.accountId ?? null,
        date: toIsoDate(t.date),
        amount: t.amount,
        name: own?.name ?? t.description,
        description: t.description,
        merchantId: t.merchantId,
        // Para o score, a ocorrência promovida ainda é o previsto a ser substituído.
        status: 'PLANNED',
        seriesActive: own?.isActive ?? true,
        dayTolerance: own?.dayTolerance ?? DEFAULT_DAY_TOLERANCE,
        amountTolerancePct: own?.amountTolerancePct ?? DEFAULT_AMOUNT_TOLERANCE_PCT,
        seriesId: t.seriesId,
      }
    }),
  )
}

/**
 * Deixa um lançamento simples em `NEEDS_REVIEW`. O ledger não edita `review`, então ele é
 * apagado e recriado na mesma transação (id novo). Não mexe em pares, conciliados, editados
 * pelo usuário (`userLocked`) nem referenciados por outros módulos.
 */
async function markForReview(
  uow: LedgerUnitOfWork,
  txn: LedgerTxn,
): Promise<{ id: string; marked: boolean }> {
  if (txn.review === 'NEEDS_REVIEW') return { id: txn.id, marked: true }
  // Recriar perderia a chave de pedido e trocaria o id que a captura/conector já devolveu.
  if (txn.occurrenceKey !== null) return { id: txn.id, marked: false }
  if (txn.transferId !== null || Object.values(txn.userLocked).some(Boolean)) {
    return { id: txn.id, marked: false }
  }
  await uow.deleteTransaction(txn.id)
  const created = await uow.createTransaction({
    accountId: txn.accountId,
    kind: txn.kind,
    amount: Math.abs(txn.amount),
    date: txn.date,
    postedDate: txn.postedDate,
    description: txn.description,
    rawDescription: txn.rawDescription,
    categoryId: txn.categoryId,
    merchantId: txn.merchantId,
    status: txn.status,
    notes: txn.notes,
    tags: txn.tags,
    source: txn.source,
    review: 'NEEDS_REVIEW',
    excludeFromBudget: txn.excludeFromBudget,
    refundOfId: txn.refundOfId,
    statementId: txn.statementId,
    statementKey: txn.statementKey,
    importBatchId: txn.importBatchId,
    importHash: txn.importHash,
    categorySource: txn.categorySource,
    aiConfidence: txn.aiConfidence,
  })
  return { id: created.transaction.id, marked: true }
}

/**
 * Ponto de entrada para captura, importação e bot: chame DEPOIS de criar o lançamento real (fora
 * de outra unit of work do ledger). `MATCHED` aplica; `AMBIGUOUS` marca para revisão e devolve
 * os candidatos (não persistidos); `NO_MATCH` não altera nada.
 */
export async function matchIncomingTransaction(
  userId: string,
  transactionId: string,
  deps: RecurringDeps,
): Promise<MatchIncomingResult> {
  return asPeriodRoutine(() => matchIncoming(userId, transactionId, deps))
}

async function matchIncoming(
  userId: string,
  transactionId: string,
  deps: RecurringDeps,
): Promise<MatchIncomingResult> {
  return deps.ledger.runInTransaction({ userId }, async (uow) => {
    const given = await requireTxn(uow, transactionId)
    const incoming = (await legsOf(uow, given))[0]!
    const base: MatchIncomingResult = {
      status: 'NO_MATCH',
      transactionId,
      originalTransactionId: transactionId,
      plannedId: null,
      applied: false,
      reviewMarked: false,
      candidates: [],
      reason: null,
    }
    if (!isEligible(incoming)) return { ...base, reason: 'NOT_ELIGIBLE' as const }

    // Trava o lançamento real antes de ler os candidatos (duplo clique, retry).
    await uow.lockOccurrenceKeys([`match:${incoming.id}`])
    if (!(await uow.findTransaction(incoming.id))) {
      return { ...base, reason: 'NOT_ELIGIBLE' as const }
    }

    const candidates = await loadCandidates(deps, uow, incoming)
    const legs = await legsOf(uow, incoming)
    const decision = matchPlanned(
      {
        id: incoming.id,
        userId,
        accountId: incoming.accountId,
        toAccountId: legs[1]?.accountId ?? null,
        date: toIsoDate(incoming.date),
        amount: incoming.amount,
        description: incoming.description,
        merchantId: incoming.merchantId,
      },
      candidates,
    )
    const byId = new Map(candidates.map((c) => [c.id, c]))
    const views = decision.candidates.map((s) => {
      const c = byId.get(s.id)!
      return { ...s, name: c.name, date: c.date, amount: c.amount, seriesId: c.seriesId }
    })
    const result = { ...base, status: decision.status, candidates: views }
    if (decision.status === 'NO_MATCH') return result
    if (await hasDependents(deps, uow, legs)) {
      return { ...result, reason: 'HAS_DEPENDENTS' as const }
    }

    if (decision.status === 'MATCHED') {
      const applied = await applyMatchInUow(deps, uow, {
        incomingId: incoming.id,
        plannedId: decision.plannedId,
      })
      return {
        ...result,
        plannedId: decision.plannedId,
        transactionId: applied.transaction.id,
        applied: true,
      }
    }
    const marked = await markForReview(uow, incoming)
    return { ...result, transactionId: marked.id, reviewMarked: marked.marked }
  })
}

/**
 * Compra à vista no cartão que corresponde a uma ocorrência (FC2-EX-13). A compra tem parcela
 * ligada e não pode ser apagada: aqui o sobrevivente é o lançamento real, que herda a série e a
 * chave da ocorrência, e o previsto é removido. Chame só para compra de UMA parcela, depois de
 * criada. `AMBIGUOUS` não altera nada.
 */
export async function adoptOccurrence(
  userId: string,
  transactionId: string,
  deps: RecurringDeps,
): Promise<MatchIncomingResult> {
  return asPeriodRoutine(() => adopt(userId, transactionId, deps))
}

async function adopt(
  userId: string,
  transactionId: string,
  deps: RecurringDeps,
): Promise<MatchIncomingResult> {
  return deps.ledger.runInTransaction({ userId }, async (uow) => {
    const real = await requireTxn(uow, transactionId)
    const base: MatchIncomingResult = {
      status: 'NO_MATCH',
      transactionId,
      originalTransactionId: transactionId,
      plannedId: null,
      applied: false,
      reviewMarked: false,
      candidates: [],
      reason: null,
    }
    if (
      (real.status !== 'PENDING' && real.status !== 'CLEARED') ||
      real.kind !== 'EXPENSE' ||
      real.seriesId !== null ||
      (real.occurrenceKey !== null && !isRequestKey(real.occurrenceKey))
    ) {
      return { ...base, reason: 'NOT_ELIGIBLE' as const }
    }
    await uow.lockOccurrenceKeys([`match:${real.id}`])

    const candidates = (await loadCandidates(deps, uow, real)).filter((c) => c.seriesId !== null)
    const decision = matchPlanned(
      {
        id: real.id,
        userId,
        accountId: real.accountId,
        date: toIsoDate(real.date),
        amount: real.amount,
        description: real.description,
        merchantId: real.merchantId,
      },
      candidates,
    )
    const byId = new Map(candidates.map((c) => [c.id, c]))
    const views = decision.candidates.map((s) => {
      const c = byId.get(s.id)!
      return { ...s, name: c.name, date: c.date, amount: c.amount, seriesId: c.seriesId }
    })
    const result = { ...base, status: decision.status, candidates: views }
    if (decision.status !== 'MATCHED') return result

    await lockPlanned(uow, [await requireTxn(uow, decision.plannedId)])
    const planned = await requireTxn(uow, decision.plannedId)
    const [series] = await deps.repo.findSeriesByIds(userId, [planned.seriesId!], uow.tx)
    if (planned.status !== 'PLANNED' && !isAwaitingRealCharge(planned, series)) {
      return { ...base, reason: 'NOT_ELIGIBLE' as const }
    }
    if (await hasDependents(deps, uow, [planned])) {
      return { ...result, reason: 'HAS_DEPENDENTS' as const }
    }

    // Apaga primeiro: libera a `occurrenceKey` (única por usuário) para a compra.
    await uow.deleteTransaction(planned.id)
    const keepCategory =
      planned.categoryId !== null &&
      (planned.userLocked.categoryId === true || real.categoryId === null)
    await uow.setTransactionLinks(
      real.id,
      {
        seriesId: planned.seriesId,
        occurrenceKey: planned.occurrenceKey,
        ...(isRequestKey(real.occurrenceKey)
          ? { importHash: requestAlias(real.occurrenceKey) }
          : {}),
        ...(keepCategory && planned.categorySource
          ? { categorySource: planned.categorySource }
          : {}),
      },
      { actor: 'SYSTEM' },
    )
    const inherited = {
      ...(keepCategory ? { categoryId: planned.categoryId } : {}),
      ...(!real.merchantId && planned.merchantId ? { merchantId: planned.merchantId } : {}),
      ...(!real.notes && planned.notes ? { notes: planned.notes } : {}),
      ...(planned.tags.length > 0 ? { tags: [...new Set([...real.tags, ...planned.tags])] } : {}),
    }
    if (Object.keys(inherited).length > 0) {
      await uow.updateTransaction(real.id, inherited, { actor: 'SYSTEM' })
    }
    return { ...result, plannedId: planned.id, applied: true }
  })
}
