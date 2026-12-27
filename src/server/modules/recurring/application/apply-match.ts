import {
  hasRefundAllocations,
  isRequestKey,
  requestAlias,
  type LedgerTxn,
  type LedgerUnitOfWork,
  type TxnLinks,
} from '@/server/modules/ledger'
import { RecurringError } from '../domain/errors'
import type { RecurringDeps } from './ports'
import { isAwaitingRealCharge, isOriginLeg, lockPlanned, requireTxn } from './shared'

export interface ApplyMatchResult {
  /** O previsto, agora `CLEARED` com os dados reais. */
  transaction: LedgerTxn
  /** Id do lançamento real removido (absorvido pelo previsto). */
  removedId: string
}

function notAllowed(message: string): never {
  throw new RecurringError('RECURRING_MATCH_NOT_ALLOWED', message)
}

/** Pernas `[origem, destino]` de um par, ou só o lançamento. */
export async function legsOf(uow: LedgerUnitOfWork, txn: LedgerTxn): Promise<LedgerTxn[]> {
  if (txn.transferId === null) return [txn]
  const legs = await uow.findTransferLegs(txn.transferId)
  return [...legs].sort((a, b) => a.amount - b.amount)
}

/** `true` se apagar/recriar o lançamento destruiria vínculos de outros módulos. */
export async function hasDependents(
  deps: Pick<RecurringDeps, 'repo'>,
  uow: LedgerUnitOfWork,
  legs: readonly LedgerTxn[],
): Promise<boolean> {
  for (const leg of legs) {
    const refunds = await uow.listTransactions({ refundOfId: leg.id, limit: 1 })
    if (refunds.items.length > 0 || (await hasRefundAllocations(uow, leg.id))) return true
  }
  return deps.repo.hasDependents(
    legs.map((l) => l.id),
    uow.tx,
  )
}

/** Vínculos do lançamento real que passam para o previsto (só os preenchidos). */
function realLinks(real: LedgerTxn, keepCategory: boolean): Partial<TxnLinks> {
  const links: Partial<TxnLinks> = {
    importHash: real.importHash,
    importBatchId: real.importBatchId,
    statementId: real.statementId,
    statementKey: real.statementKey,
    refundOfId: real.refundOfId,
    ...(keepCategory
      ? {}
      : { categorySource: real.categorySource, aiConfidence: real.aiConfidence }),
  }
  return Object.fromEntries(Object.entries(links).filter(([, value]) => value !== null))
}

/**
 * Dentro de uma unit of work ainda sem escritas: o previsto vira `CLEARED` com valor, data e
 * descrição reais e o lançamento real é removido (sem dupla contagem). RN-06.
 */
export async function applyMatchInUow(
  deps: Pick<RecurringDeps, 'repo'>,
  uow: LedgerUnitOfWork,
  input: { incomingId: string; plannedId: string },
): Promise<ApplyMatchResult> {
  if (input.incomingId === input.plannedId) notAllowed('Um lançamento não casa com ele mesmo.')
  await lockPlanned(uow, [
    await requireTxn(uow, input.plannedId),
    { id: input.incomingId, occurrenceKey: null },
  ])
  const planned = await requireTxn(uow, input.plannedId)
  const incoming = await requireTxn(uow, input.incomingId)

  const [series] = planned.seriesId
    ? await deps.repo.findSeriesByIds(uow.ctx.userId, [planned.seriesId], uow.tx)
    : []
  // Promovido por data ou confirmado sozinho ainda espera o lançamento real: também absorve.
  if (planned.status !== 'PLANNED' && !isAwaitingRealCharge(planned, series)) {
    throw new RecurringError('RECURRING_NOT_PLANNED', 'O previsto já foi confirmado ou casado.')
  }
  if (incoming.status === 'PLANNED' || incoming.status === 'RECONCILED') {
    notAllowed('Só um lançamento efetivado e não conciliado pode ser casado.')
  }
  if (
    incoming.seriesId !== null ||
    (incoming.occurrenceKey !== null && !isRequestKey(incoming.occurrenceKey))
  ) {
    notAllowed('O lançamento real já pertence a uma ocorrência.')
  }
  const plannedLegs = await legsOf(uow, planned)
  const realLegs = await legsOf(uow, incoming)
  const sameShape =
    plannedLegs.length === realLegs.length &&
    plannedLegs.every((leg, i) => leg.accountId === realLegs[i]!.accountId)
  if (!sameShape || !isOriginLeg(planned) || !isOriginLeg(incoming)) {
    notAllowed('Contas diferentes: o previsto não corresponde a este lançamento.')
  }
  if (Math.sign(planned.amount) !== Math.sign(incoming.amount) || incoming.kind === 'ADJUSTMENT') {
    notAllowed('Tipo ou sinal incompatível com o previsto.')
  }
  if (series && !series.isActive) notAllowed('A série do previsto está inativa.')
  if (planned.seriesId === null && (await deps.repo.hasDependents([planned.id], uow.tx))) {
    notAllowed('Parcelas de cartão ou empréstimo não são previstos casáveis.')
  }
  if (await hasDependents(deps, uow, realLegs)) {
    notAllowed('O lançamento real tem parcelas, estornos ou conciliação vinculados.')
  }

  // Apaga primeiro: libera o `importHash` (único por usuário) para o previsto.
  await uow.deleteTransaction(incoming.id)

  const pair = planned.transferId !== null
  // Categoria de regra é palpite: não vence a que o dono informou no previsto.
  const keepCategory =
    planned.userLocked.categoryId === true ||
    incoming.categoryId === null ||
    (incoming.categorySource === 'RULE' && planned.categoryId !== null)
  const updated = await uow.updateTransaction(planned.id, {
    amount: Math.abs(incoming.amount),
    date: incoming.date,
    description: incoming.description,
    status: 'CLEARED',
    ...(incoming.postedDate ? { postedDate: incoming.postedDate } : {}),
    ...(keepCategory ? {} : { categoryId: incoming.categoryId }),
    ...(incoming.merchantId && !planned.userLocked.merchantId
      ? { merchantId: incoming.merchantId }
      : {}),
    ...(incoming.notes && !planned.userLocked.notes ? { notes: incoming.notes } : {}),
    ...(incoming.tags.length > 0 && !planned.userLocked.tags
      ? { tags: [...new Set([...planned.tags, ...incoming.tags])] }
      : {}),
    ...(!pair && incoming.kind !== planned.kind ? { kind: incoming.kind } : {}),
    ...(!pair && incoming.excludeFromBudget ? { excludeFromBudget: true } : {}),
  })

  let transaction = updated.transaction
  for (const [index, real] of realLegs.entries()) {
    const links = realLinks(real, keepCategory)
    // Preserva o pedido (captura/conector): idempotência e desfazer continuam achando.
    if (isRequestKey(real.occurrenceKey)) links.importHash = requestAlias(real.occurrenceKey)
    if (Object.keys(links).length === 0) continue
    const linked = await uow.setTransactionLinks(plannedLegs[index]!.id, links, { actor: 'SYSTEM' })
    if (index === 0) {
      const { skippedFields, ...row } = linked
      void skippedFields
      transaction = row
    }
  }
  return { transaction, removedId: incoming.id }
}

export async function applyMatch(
  userId: string,
  input: { incomingId: string; plannedId: string },
  deps: RecurringDeps,
): Promise<ApplyMatchResult> {
  return deps.ledger.runInTransaction({ userId }, (uow) => applyMatchInUow(deps, uow, input))
}
