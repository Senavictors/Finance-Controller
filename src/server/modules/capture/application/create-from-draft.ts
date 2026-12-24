/**
 * Grava um rascunho no ledger (FC2-F2-03, ADR-025): a mesma função serve sheet, bot e MCP.
 *
 * Idempotência sem tabela nova: `occurrenceKey = capture:<clientRequestId>` (única por usuário)
 * na transação criada, na perna de saída ou na 1ª parcela. Em conta e transferência a chave entra
 * no mesmo commit. No cartão ela é gravada logo depois da compra (o módulo de cartões não a
 * aceita): se falhar, a compra é apagada. Se o processo morrer entre os dois passos, a compra
 * fica sem chave e um reenvio a duplica.
 */
import { REFUND_TAG } from '@/server/modules/reports'
import { isLedgerError, type LedgerTxn, type TxnStatus } from '@/server/modules/ledger'
import { matchPlannedHook, runAfterCreate, type AfterCreateHook } from './after-create-hooks'
import type { CaptureAccount, CaptureDeps, CaptureInput, CaptureResult } from './ports'
import {
  captureKey,
  cashImpact,
  findCaptured,
  isoDay,
  loadDraftAccounts,
  logFailure,
  todayOf,
  translateCardsError,
} from './shared'

export async function createFromDraft(
  deps: CaptureDeps,
  userId: string,
  input: CaptureInput,
): Promise<CaptureResult> {
  const existing = await findCaptured(deps, userId, input.clientRequestId)
  if (existing) return describeExisting(deps, userId, input.clientRequestId, existing)

  const { account } = await loadDraftAccounts(deps, userId, input)
  const rule = input.kind === 'TRANSFER' ? null : await classify(deps, userId, input)
  const merchantId =
    input.kind === 'TRANSFER'
      ? null
      : await resolveMerchant(deps, userId, rule?.patch.merchantName ?? input.description)

  let result: CaptureResult
  try {
    if (input.kind === 'TRANSFER') result = await createTransferCapture(deps, userId, input)
    else if (account.type === 'CREDIT_CARD') {
      result = await createCardCapture(deps, userId, input, account, merchantId, rule)
    } else result = await createCashCapture(deps, userId, input, merchantId, rule)
  } catch (error) {
    // Corrida entre duas requisições iguais: a outra gravou a chave primeiro.
    if (isLedgerError(error) && error.code === 'LEDGER_DUPLICATE_KEY') {
      const winner = await findCaptured(deps, userId, input.clientRequestId)
      if (winner) return describeExisting(deps, userId, input.clientRequestId, winner)
    }
    throw error
  }

  const extra: AfterCreateHook[] = deps.matchPlanned
    ? [matchPlannedHook(deps.matchPlanned, deps.adoptOccurrence)]
    : []
  if (merchantId) extra.push(() => deps.merchants.refresh(userId, merchantId))
  await runAfterCreate(
    result,
    { userId, kind: input.kind, merchantId, transactionIds: result.transactionIds },
    extra,
  )
  return result
}

async function resolveMerchant(
  deps: CaptureDeps,
  userId: string,
  description: string,
): Promise<string | null> {
  try {
    return (await deps.merchants.resolve(userId, description))?.id ?? null
  } catch (error) {
    logFailure('resolução do estabelecimento', error)
    return null
  }
}

type RuleMatch = Awaited<ReturnType<NonNullable<CaptureDeps['rules']>['classify']>>[number]

/** Regras do dono; a categoria informada nunca é trocada. Falha não impede a captura. */
async function classify(
  deps: CaptureDeps,
  userId: string,
  input: CaptureInput,
): Promise<RuleMatch | null> {
  if (!deps.rules) return null
  try {
    const kind = input.isRefund ? 'ADJUSTMENT' : input.kind === 'INCOME' ? 'INCOME' : 'EXPENSE'
    const [match] = await deps.rules.classify(userId, [
      {
        description: input.rawText ?? input.description,
        amountCents: input.amountCents,
        accountId: input.accountId,
        kind,
        categoryId: input.categoryId,
      },
    ])
    return match ?? null
  } catch (error) {
    logFailure('regras de categorização', error)
    return null
  }
}

function statusOf(deps: CaptureDeps, date: Date): 'CLEARED' | 'PLANNED' {
  return isoDay(date) <= todayOf(deps) ? 'CLEARED' : 'PLANNED'
}

function normalizeTags(tags: string[]): string[] {
  return [...new Set(tags.map((tag) => tag.trim().toLocaleLowerCase('pt-BR')).filter(Boolean))]
}

function categorySourceOf(input: CaptureInput, rule: RuleMatch | null) {
  if (input.categoryId) {
    return input.userLockedFields.includes('categoryId')
      ? ({ categorySource: 'USER' } as const)
      : {}
  }
  return rule?.patch.categoryId ? ({ categorySource: 'RULE' } as const) : {}
}

async function createCashCapture(
  deps: CaptureDeps,
  userId: string,
  input: CaptureInput,
  merchantId: string | null,
  rule: RuleMatch | null,
): Promise<CaptureResult> {
  const status = statusOf(deps, input.date)
  const tags = normalizeTags([...input.tags, ...(rule?.patch.tags ?? [])])
  // Estorno segue a convenção de relatórios e importação: ajuste positivo com a tag, que abate
  // o gasto da categoria em vez de contar como renda.
  const { transaction } = await deps.ledger.createTransaction(
    { userId },
    {
      accountId: input.accountId,
      kind: input.isRefund ? 'ADJUSTMENT' : (input.kind as 'EXPENSE' | 'INCOME'),
      amount: input.amountCents,
      date: input.date,
      description: input.description,
      rawDescription: input.rawText ?? null,
      categoryId: input.categoryId ?? rule?.patch.categoryId ?? null,
      merchantId,
      excludeFromBudget: rule?.patch.excludeFromBudget,
      status,
      source: input.source,
      review: 'REVIEWED',
      tags: input.isRefund ? [...new Set([...tags, REFUND_TAG])] : tags,
      occurrenceKey: captureKey(input.clientRequestId),
      ...categorySourceOf(input, rule),
    },
  )
  return {
    transactionIds: [transaction.id],
    purchaseId: null,
    statement: null,
    impactsCycleCash: true,
    status,
    undoToken: input.clientRequestId,
    duplicate: false,
  }
}

async function createTransferCapture(
  deps: CaptureDeps,
  userId: string,
  input: CaptureInput,
): Promise<CaptureResult> {
  const status = statusOf(deps, input.date)
  const { outgoing, incoming } = await deps.ledger.createTransfer(
    { userId },
    {
      sourceAccountId: input.accountId,
      destinationAccountId: input.toAccountId!,
      amount: input.amountCents,
      date: input.date,
      description: input.description,
      status,
      source: input.source,
      review: 'REVIEWED',
      tags: normalizeTags(input.tags),
      outgoing: { occurrenceKey: captureKey(input.clientRequestId) },
    },
  )
  return {
    transactionIds: [outgoing.id, incoming.id],
    purchaseId: null,
    statement: null,
    impactsCycleCash: true,
    status,
    undoToken: input.clientRequestId,
    duplicate: false,
  }
}

async function createCardCapture(
  deps: CaptureDeps,
  userId: string,
  input: CaptureInput,
  account: CaptureAccount,
  merchantId: string | null,
  rule: RuleMatch | null,
): Promise<CaptureResult> {
  const ctx = { userId }
  let created
  try {
    created = await deps.cards.createCardPurchase(ctx, {
      accountId: input.accountId,
      amount: input.amountCents,
      installmentCount: input.installments?.count ?? 1,
      date: input.date,
      description: input.description,
      categoryId: input.categoryId ?? rule?.patch.categoryId ?? null,
      merchantId,
      source: input.source,
    })
  } catch (error) {
    throw translateCardsError(error)
  }

  const first = created.installments[0]!
  try {
    await deps.ledger.setTransactionLinks(ctx, first.transactionId, {
      occurrenceKey: captureKey(input.clientRequestId),
      ...categorySourceOf(input, rule),
    })
  } catch (error) {
    try {
      await deps.cards.deleteCardPurchase(ctx, created.purchase.id)
    } catch (compensation) {
      logFailure('compensação da compra sem chave', compensation)
    }
    throw error
  }

  const transactionIds = created.installments.map((item) => item.transactionId)
  await tagInstallments(
    deps,
    userId,
    transactionIds,
    normalizeTags([...input.tags, ...(rule?.patch.tags ?? [])]),
  )
  await applyRuleToInstallments(deps, userId, input, rule, transactionIds)

  return {
    transactionIds,
    purchaseId: created.purchase.id,
    ...(await cashImpact(deps, userId, account, first.statementKey)),
    status: statusOf(deps, input.date),
    undoToken: input.clientRequestId,
    duplicate: false,
  }
}

/** A compra no cartão não recebe tags; `SYSTEM` não trava o lançamento (não bloqueia o undo). */
async function tagInstallments(
  deps: CaptureDeps,
  userId: string,
  transactionIds: string[],
  tags: string[],
): Promise<void> {
  if (tags.length === 0) return
  try {
    for (const id of transactionIds) {
      await deps.ledger.updateTransaction({ userId }, id, { tags }, { actor: 'SYSTEM' })
    }
  } catch (error) {
    logFailure('gravação de tags', error)
  }
}

/** Origem da categoria nas demais parcelas e "fora do orçamento" em todas. */
async function applyRuleToInstallments(
  deps: CaptureDeps,
  userId: string,
  input: CaptureInput,
  rule: RuleMatch | null,
  transactionIds: string[],
): Promise<void> {
  if (!rule) return
  const exclude = rule.patch.excludeFromBudget
  const fromRule = !input.categoryId && Boolean(rule.patch.categoryId)
  try {
    for (const [index, id] of transactionIds.entries()) {
      if (exclude !== undefined) {
        await deps.ledger.updateTransaction(
          { userId },
          id,
          { excludeFromBudget: exclude },
          { actor: 'SYSTEM' },
        )
      }
      if (fromRule && index > 0) {
        await deps.ledger.setTransactionLinks({ userId }, id, { categorySource: 'RULE' })
      }
    }
  } catch (error) {
    logFailure('aplicação de regra nas parcelas', error)
  }
}

/** Reconstrói o resultado de uma captura já gravada, sem escrever. */
async function describeExisting(
  deps: CaptureDeps,
  userId: string,
  clientRequestId: string,
  first: LedgerTxn,
): Promise<CaptureResult> {
  const base = {
    purchaseId: null,
    statement: null,
    impactsCycleCash: true,
    status: plannedOrCleared(deps, first.status, first.date),
    undoToken: clientRequestId,
    duplicate: true,
  }
  if (first.transferId) {
    const legs = await transferLegs(deps, userId, first)
    return { ...base, transactionIds: legs.map((leg) => leg.id) }
  }
  const purchase = await deps.purchases.findByTransaction(userId, first.id)
  if (!purchase) return { ...base, transactionIds: [first.id] }

  const account = await deps.accounts.findById(userId, first.accountId)
  return {
    ...base,
    transactionIds: purchase.transactionIds,
    purchaseId: purchase.purchaseId,
    ...(account ? await cashImpact(deps, userId, account, first.statementKey) : {}),
  }
}

function plannedOrCleared(deps: CaptureDeps, status: TxnStatus, date: Date) {
  return status === 'PLANNED' ? 'PLANNED' : statusOf(deps, date)
}

/** As duas pernas de uma transferência, origem primeiro. */
export async function transferLegs(
  deps: CaptureDeps,
  userId: string,
  outgoing: LedgerTxn,
): Promise<LedgerTxn[]> {
  const others: LedgerTxn[] = []
  let cursor: string | undefined
  do {
    const page = await deps.ledger.listTransactions(
      { userId },
      { from: outgoing.date, to: outgoing.date, kind: 'TRANSFER', cursor, limit: 100 },
    )
    others.push(
      ...page.items.filter((t) => t.transferId === outgoing.transferId && t.id !== outgoing.id),
    )
    cursor = page.nextCursor ?? undefined
  } while (cursor && others.length === 0)
  return [outgoing, ...others]
}
