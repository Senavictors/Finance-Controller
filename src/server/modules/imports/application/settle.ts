/**
 * O que a importação reconhece além de gasto e renda (FC2-EX-20): pagamento de fatura e
 * transferência entre contas próprias. Decide com o motor de sugestões (`matching`) e grava pelos
 * mesmos use-cases das sugestões manuais, na mesma transação do lançamento.
 */
import { isCardConfigured } from '@/server/modules/cards'
import {
  countsInPeriodLock,
  hasRefundAllocations,
  periodAllowed,
  type CreateTransactionInput,
  type LedgerTxn,
  type LedgerUnitOfWork,
  type TxnStatus,
} from '@/server/modules/ledger'
import {
  TRANSFER_DAY_WINDOW,
  applyCardPaymentSuggestion,
  applyTransferSuggestion,
  indicatesTransfer,
  isConvertible,
  suggestCardPayments,
  suggestTransfers,
  type CashMovement,
  type MatchingDeps,
  type OpenStatement,
} from '@/server/modules/matching'

import { cardBrandOf, counterpartyBrand } from '../domain/card-payment'
import type { PlannedEntry } from '../domain/entries'
import type { ConvertedOriginal, ImportAccountRef, MergeLogEntry } from './ports'

const DAY_MS = 86_400_000
const isoDay = (date: Date) => date.toISOString().slice(0, 10)

/** Item do lote que ainda pode ser gravado, com a conta resolvida. */
export interface SettleItem {
  entry: PlannedEntry
  account: ImportAccountRef
}

// ---- pagamento de fatura -----------------------------------------------------------------

export interface CardCandidate {
  card: string
  statements: Array<{
    statementId: string
    statementKey: string
    openCents: number
    dueDate: string
  }>
}

export type PendingPaymentReason =
  /** Nenhuma fatura fechada em que o valor caiba. */
  | 'NO_STATEMENT'
  /** Mais de uma fatura possível. */
  | 'AMBIGUOUS'
  /** Creditaria um cartão em período já conferido. */
  | 'RECONCILED_PERIOD'
  /** A gravação do pagamento foi recusada. */
  | 'REFUSED'

export type PaymentPlan =
  | {
      pay: true
      cardId: string
      card: string
      statementId: string
      statementKey: string
    }
  | {
      pay: false
      reason: PendingPaymentReason
      candidates: CardCandidate[]
      /** Cartão conferido que impede, com a data da conferência. */
      blockedBy?: { card: string; until: string }
    }

export const cardAccounts = (accounts: Iterable<ImportAccountRef>) =>
  [...accounts].filter((account) => account.type === 'CREDIT_CARD' && !account.isArchived)

/** Cartões que a saída pode estar pagando; `null` se não é pagamento de cartão. */
export function payableCards(
  description: string,
  markedAsPayment: boolean,
  cards: readonly ImportAccountRef[],
): ImportAccountRef[] | null {
  if (markedAsPayment) return [...cards]
  const brand = counterpartyBrand(description)
  if (!brand) return null
  const found = cards.filter((card) => cardBrandOf(card) === brand)
  return found.length > 0 ? found : null
}

/**
 * Um pagamento por vez, em ordem de data, abatendo o em aberto. Vale o que o motor de sugestões
 * aponta sem ambiguidade; parcial só quando um único cartão é possível.
 */
export async function planPayments(
  conc: MatchingDeps,
  userId: string,
  items: ReadonlyArray<SettleItem & { cards: ImportAccountRef[] }>,
  reconciledUntil: (accountIds: string[]) => Promise<ReadonlyMap<string, Date>>,
): Promise<Map<string, PaymentPlan>> {
  const plans = new Map<string, PaymentPlan>()
  if (items.length === 0) return plans
  const configured = new Set(
    (await conc.cards.repo.listAccounts(userId))
      .filter((account) => account.type === 'CREDIT_CARD' && isCardConfigured(account))
      .map((account) => account.id),
  )
  const statements = new Map<string, OpenStatement & { cardId: string }>()
  const wanted = new Set(items.flatMap((item) => item.cards.map((card) => card.id)))
  for (const cardId of wanted) {
    if (!configured.has(cardId)) continue
    const card = items.flatMap((item) => item.cards).find((item) => item.id === cardId)!
    for (const s of await conc.listStatements(userId, cardId)) {
      if (s.open <= 0) continue
      statements.set(s.id, {
        cardId,
        statementId: s.id,
        cardName: card.name,
        statementKey: s.statementKey,
        closingDate: isoDay(s.closingDate),
        dueDate: isoDay(s.dueDate),
        open: s.open,
      })
    }
  }
  const limits = await reconciledUntil([...wanted])

  const ordered = [...items].sort((a, b) => a.entry.date.getTime() - b.entry.date.getTime())
  for (const { entry, account, cards } of ordered) {
    const open = [...statements.values()].filter(
      (statement) => statement.open > 0 && cards.some((card) => card.id === statement.cardId),
    )
    const candidates: CardCandidate[] = cards.map((card) => ({
      card: card.name,
      statements: open
        .filter((statement) => statement.cardId === card.id)
        .map((statement) => ({
          statementId: statement.statementId,
          statementKey: statement.statementKey,
          openCents: statement.open,
          dueDate: statement.dueDate,
        })),
    }))
    const movement: CashMovement = {
      id: entry.externalId,
      accountId: account.id,
      accountName: account.name,
      date: isoDay(entry.date),
      amount: -entry.ledgerAmount,
      description: entry.description,
    }
    const found = suggestCardPayments([movement], open)
    const clear = found.filter((suggestion) => !suggestion.ambiguous)
    const chosen = clear.length === 1 ? clear[0]! : null
    const statement = chosen ? statements.get(chosen.statement.statementId)! : null
    const oneCard = new Set(found.map((s) => statements.get(s.statement.statementId)!.cardId)).size
    if (!chosen || !statement || (!chosen.total && oneCard > 1)) {
      plans.set(entry.externalId, {
        pay: false,
        reason: found.length > 0 ? 'AMBIGUOUS' : 'NO_STATEMENT',
        candidates,
      })
      continue
    }
    const until = limits.get(statement.cardId)
    if (until && isoDay(entry.date) <= isoDay(until) && !periodAllowed()) {
      plans.set(entry.externalId, {
        pay: false,
        reason: 'RECONCILED_PERIOD',
        candidates,
        blockedBy: { card: statement.cardName, until: isoDay(until) },
      })
      continue
    }
    statement.open -= entry.ledgerAmount
    plans.set(entry.externalId, {
      pay: true,
      cardId: statement.cardId,
      card: statement.cardName,
      statementId: statement.statementId,
      statementKey: statement.statementKey,
    })
  }
  return plans
}

// ---- transferência entre contas próprias -------------------------------------------------

export interface TransferSide {
  accountName: string
  date: string
  description: string
}

export type PossibleTransferReason =
  /** Algum dos lados tem outro par possível. */
  | 'AMBIGUOUS'
  /** O outro lado está conciliado. */
  | 'OTHER_RECONCILED'
  /** Só um dos lados fala em transferência. */
  | 'WEAK'
  /** Converter mudaria saldo já conferido. */
  | 'RECONCILED_PERIOD'
  /** A linha do dono já está gravada como lançamento comum. */
  | 'ALREADY_RECORDED'
  /** A conversão foi recusada. */
  | 'REFUSED'

export interface TransferPair {
  /** `externalId` do item do arquivo. */
  externalId: string
  /** O item do arquivo é a saída. */
  outgoing: boolean
  /** Lançamento já gravado; `null` quando os dois lados são do próprio arquivo. */
  otherId: string | null
  from: TransferSide
  to: TransferSide
  /** Centavos, positivo. */
  amountCents: number
}

export interface TransferPlans {
  convert: Map<string, TransferPair>
  possible: Array<TransferPair & { reason: PossibleTransferReason }>
  unpaired: SettleItem[]
}

export const sideOf = (movement: CashMovement): TransferSide => ({
  accountName: movement.accountName,
  date: movement.date,
  description: movement.description,
})

/** Lançamentos das contas (fora cartões) que ainda podem virar perna, e os conciliados. */
export async function existingMovements(
  conc: MatchingDeps,
  userId: string,
  accounts: ReadonlyMap<string, string>,
  period: { from: Date; to: Date },
): Promise<Array<CashMovement & { txn: LedgerTxn }>> {
  const movements: Array<CashMovement & { txn: LedgerTxn }> = []
  let cursor: string | undefined
  do {
    const page = await conc.ledger.listTransactions(
      { userId },
      { ...period, limit: 100, ...(cursor ? { cursor } : {}) },
    )
    for (const txn of page.items) {
      const accountName = accounts.get(txn.accountId)
      // Conciliado não converte, mas entra para virar "possível".
      const status = txn.status === 'RECONCILED' ? 'CLEARED' : txn.status
      if (accountName === undefined || !isConvertible({ ...txn, status })) continue
      movements.push({
        txn,
        id: txn.id,
        accountId: txn.accountId,
        accountName,
        date: isoDay(txn.date),
        amount: txn.amount,
        description: txn.description,
      })
    }
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return movements
}

/** Tem estorno, parcela ou aporte: o ledger recusaria a conversão. */
export function hasLinks(conc: MatchingDeps, userId: string, id: string): Promise<boolean> {
  return conc.ledger.runInTransaction({ userId }, async (uow) => {
    const refunds = await uow.listTransactions({ refundOfId: id, limit: 1 })
    return (
      refunds.items.length > 0 ||
      (await hasRefundAllocations(uow, id)) ||
      (await conc.hasDependents([id], uow.tx))
    )
  })
}

/** Converter move o lado existente para a data da saída: muda algum saldo conferido? */
export function changesConferred(
  sides: ReadonlyArray<{
    account: ImportAccountRef
    before: { date: Date; status: TxnStatus }
    after: { date: Date; status: TxnStatus }
  }>,
  limits: ReadonlyMap<string, Date>,
): boolean {
  return sides.some(({ account, before, after }) => {
    const until = limits.get(account.id)
    if (!until) return false
    const counts = (side: { date: Date; status: TxnStatus }) =>
      countsInPeriodLock(account.type ?? 'CHECKING', side.status) &&
      isoDay(side.date) <= isoDay(until)
    return counts(before) !== counts(after)
  })
}

export async function planTransfers(
  conc: MatchingDeps,
  userId: string,
  items: readonly SettleItem[],
  accounts: readonly ImportAccountRef[],
  reconciledUntil: (accountIds: string[]) => Promise<ReadonlyMap<string, Date>>,
  /** Lançamentos já tomados pelas transferências com o dono (FC2-EX-21). */
  taken: ReadonlySet<string> = new Set(),
): Promise<TransferPlans> {
  const plans: TransferPlans = { convert: new Map(), possible: [], unpaired: [] }
  if (items.length === 0) return plans
  const cash = new Map(
    accounts.filter((a) => a.type !== 'CREDIT_CARD').map((a) => [a.id, a] as const),
  )
  const times = items.map((item) => item.entry.date.getTime())
  const window = TRANSFER_DAY_WINDOW * DAY_MS
  const existing = await existingMovements(
    conc,
    userId,
    new Map([...cash.values()].map((a) => [a.id, a.name])),
    { from: new Date(Math.min(...times) - window), to: new Date(Math.max(...times) + window) },
  )
  const fresh = new Map(
    items.map(({ entry, account }) => [
      `new:${entry.externalId}`,
      {
        entry,
        account,
        movement: {
          id: `new:${entry.externalId}`,
          accountId: account.id,
          accountName: account.name,
          date: isoDay(entry.date),
          amount: entry.ledgerKind === 'EXPENSE' ? -entry.ledgerAmount : entry.ledgerAmount,
          description: entry.description,
        } satisfies CashMovement,
      },
    ]),
  )
  const suggestions = suggestTransfers([
    ...[...fresh.values()].map((item) => item.movement),
    ...existing.filter((movement) => !taken.has(movement.id)),
  ])
  const byId = new Map(existing.map((movement) => [movement.id, movement]))
  const limits = await reconciledUntil([...cash.keys()])

  for (const [id, { entry, account, movement }] of fresh) {
    const outgoing = movement.amount < 0
    const mine = suggestions.filter((s) => (outgoing ? s.outgoing : s.incoming).id === id)
    let listed = false
    for (const suggestion of mine) {
      const other = outgoing ? suggestion.incoming : suggestion.outgoing
      const pair: TransferPair = {
        externalId: entry.externalId,
        outgoing,
        otherId: fresh.has(other.id) ? null : other.id,
        from: sideOf(suggestion.outgoing),
        to: sideOf(suggestion.incoming),
        amountCents: suggestion.incoming.amount,
      }
      const hints = [indicatesTransfer(movement.description, other.accountName)]
      hints.push(indicatesTransfer(other.description, movement.accountName))
      // Mesmo valor sem nenhum sinal de transferência é coincidência de compra: não lista.
      if (!hints.some(Boolean)) continue
      // Os dois lados do arquivo: lista uma vez, do lado da saída.
      if (pair.otherId === null) {
        if (outgoing) plans.possible.push({ ...pair, reason: 'REFUSED' })
        listed = true
        continue
      }
      listed = true
      const txn = byId.get(other.id)!.txn
      if (txn.status !== 'RECONCILED' && (await hasLinks(conc, userId, txn.id))) continue
      const reason: PossibleTransferReason | null =
        txn.status === 'RECONCILED'
          ? 'OTHER_RECONCILED'
          : suggestion.ambiguous
            ? 'AMBIGUOUS'
            : !hints.every(Boolean)
              ? 'WEAK'
              : null
      if (reason) {
        plans.possible.push({ ...pair, reason })
        continue
      }
      const outDate = outgoing ? entry.date : txn.date
      const status: TxnStatus =
        entry.status === 'PENDING' || txn.status === 'PENDING' ? 'PENDING' : 'CLEARED'
      const conferred = changesConferred(
        [
          {
            account: cash.get(txn.accountId)!,
            before: txn,
            after: { date: outDate, status },
          },
          { account, before: entry, after: { date: outDate, status } },
        ],
        limits,
      )
      if (conferred && !periodAllowed()) {
        plans.possible.push({ ...pair, reason: 'RECONCILED_PERIOD' })
        continue
      }
      plans.convert.set(entry.externalId, pair)
    }
    if (!listed && indicatesTransfer(movement.description)) plans.unpaired.push({ entry, account })
  }
  return plans
}

// ---- gravação ----------------------------------------------------------------------------

/** A conciliação dentro de uma unit of work já aberta. */
function within(conc: MatchingDeps, uow: LedgerUnitOfWork): MatchingDeps {
  const ledger: MatchingDeps['ledger'] = {
    ...conc.ledger,
    runInTransaction: <T>(_ctx: unknown, fn: (inner: LedgerUnitOfWork) => Promise<T>) => fn(uow),
  }
  return { ...conc, ledger, cards: { ...conc.cards, ledger } }
}

function originalOf(txn: LedgerTxn): ConvertedOriginal {
  return {
    accountId: txn.accountId,
    kind: txn.kind === 'INCOME' ? 'INCOME' : 'EXPENSE',
    amount: txn.amount,
    date: txn.date.toISOString(),
    postedDate: txn.postedDate?.toISOString() ?? null,
    description: txn.description,
    rawDescription: txn.rawDescription,
    notes: txn.notes,
    tags: txn.tags,
    categoryId: txn.categoryId,
    categorySource: txn.categorySource,
    aiConfidence: txn.aiConfidence,
    merchantId: txn.merchantId,
    status: txn.status === 'PENDING' ? 'PENDING' : 'CLEARED',
    source: txn.source,
    review: txn.review,
    excludeFromBudget: txn.excludeFromBudget,
    importHash: txn.importHash,
    importBatchId: txn.importBatchId,
    occurrenceKey: txn.occurrenceKey,
  }
}

/** Grava o registro do desfazer na mesma transação do item. */
export type RecordMerge = (
  entries: readonly MergeLogEntry[],
  tx?: LedgerUnitOfWork['tx'],
) => Promise<void>

/** O histórico do lote não guarda o nome nem o CNPJ do dono. */
function cleanOriginal(conc: MatchingDeps, original: ConvertedOriginal): ConvertedOriginal {
  const clean = conc.scrub ?? ((text: string) => text)
  return {
    ...original,
    description: clean(original.description),
    rawDescription: original.rawDescription === null ? null : clean(original.rawDescription),
    notes: original.notes === null ? null : clean(original.notes),
  }
}

/** Cria o lançamento e o converte com o outro lado numa transação só. */
export function createAsTransfer(
  conc: MatchingDeps,
  userId: string,
  pair: TransferPair,
  data: CreateTransactionInput,
  record: RecordMerge,
) {
  const otherId = pair.otherId!
  return conc.ledger.runInTransaction({ userId }, async (uow) => {
    await uow.lockOccurrenceKeys([`match:${otherId}`])
    const other = await uow.findTransaction(otherId)
    const { transaction } = await uow.createTransaction(data)
    const legs = await applyTransferSuggestion(within(conc, uow), userId, {
      outgoingId: pair.outgoing ? transaction.id : otherId,
      incomingId: pair.outgoing ? otherId : transaction.id,
    })
    const log: MergeLogEntry = {
      type: 'TRANSFER_CONVERTED',
      transactionId: pair.outgoing ? legs.outgoingId : legs.incomingId,
      original: cleanOriginal(conc, originalOf(other!)),
    }
    await record([log], uow.tx)
    return { outgoingId: legs.outgoingId, incomingId: legs.incomingId, log }
  })
}

/**
 * A linha já está gravada como lançamento comum: cria só a outra perna e converte as duas. A
 * perna que já existia recebe a chave da linha, para o reenvio não duplicar.
 */
export function adoptAsTransfer(
  conc: MatchingDeps,
  userId: string,
  existingId: string,
  other: { accountId: string; importBatchId: string },
  lineHash: string,
  record: RecordMerge,
) {
  return conc.ledger.runInTransaction({ userId }, async (uow) => {
    await uow.lockOccurrenceKeys([`match:${existingId}`])
    const existing = (await uow.findTransaction(existingId))!
    const outgoing = existing.amount < 0
    const { transaction } = await uow.createTransaction({
      accountId: other.accountId,
      kind: outgoing ? 'INCOME' : 'EXPENSE',
      amount: Math.abs(existing.amount),
      date: existing.date,
      description: conc.scrub?.(existing.description) ?? existing.description,
      status: existing.status === 'PENDING' ? 'PENDING' : 'CLEARED',
      source: 'IMPORT',
      review: 'REVIEWED',
      importBatchId: other.importBatchId,
    })
    const legs = await applyTransferSuggestion(within(conc, uow), userId, {
      outgoingId: outgoing ? existing.id : transaction.id,
      incomingId: outgoing ? transaction.id : existing.id,
    })
    if (!existing.importHash) {
      await uow.setTransactionLinks(
        outgoing ? legs.outgoingId : legs.incomingId,
        { importHash: lineHash },
        { actor: 'SYSTEM' },
      )
    }
    const log: MergeLogEntry = {
      type: 'TRANSFER_CONVERTED',
      transactionId: outgoing ? legs.incomingId : legs.outgoingId,
      original: cleanOriginal(conc, originalOf(existing)),
    }
    await record([log], uow.tx)
    return { outgoingId: legs.outgoingId, incomingId: legs.incomingId, log }
  })
}

/** Cria a transferência com o dono (as duas pernas) e o registro dela. */
export function createOwnTransfer(
  conc: MatchingDeps,
  userId: string,
  input: Parameters<LedgerUnitOfWork['createTransfer']>[0],
  record: RecordMerge,
) {
  return conc.ledger.runInTransaction({ userId }, async (uow) => {
    const pair = await uow.createTransfer(input)
    const log: MergeLogEntry[] = [pair.outgoing.id, pair.incoming.id].map((transactionId) => ({
      type: 'TRANSFER_CREATED',
      transactionId,
    }))
    await record(log, uow.tx)
    return { outgoingId: pair.outgoing.id, incomingId: pair.incoming.id, log }
  })
}

/** Cria a saída e a converte em pagamento da fatura numa transação só. */
export function createAsCardPayment(
  conc: MatchingDeps,
  userId: string,
  statementId: string,
  data: CreateTransactionInput,
  cardAccountId: string,
  record: RecordMerge,
) {
  return conc.ledger.runInTransaction({ userId }, async (uow) => {
    // Ordem de locks do pagamento: fatura antes das linhas do ledger.
    await conc.cards.repo.lockStatements(userId, [statementId], uow.tx)
    const { transaction } = await uow.createTransaction(data)
    const paid = await applyCardPaymentSuggestion(within(conc, uow), userId, {
      transactionId: transaction.id,
      statementId,
    })
    const log: MergeLogEntry = {
      type: 'CARD_PAYMENT_CREATED',
      transactionId: paid.sourceTransactionId,
      cardAccountId,
    }
    await record([log], uow.tx)
    return { transactionId: paid.sourceTransactionId, log }
  })
}
