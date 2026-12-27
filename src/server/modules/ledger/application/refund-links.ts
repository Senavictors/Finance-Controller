/**
 * Vínculo de estorno e reembolso com o gasto (FC2-EX-22): o mesmo `refundOfId` da importação
 * (FC2-EX-20), gravado por `setTransactionLinks`. Só o vínculo muda: valor, data, conta, tipo,
 * situação e saldo ficam como estão, inclusive em lançamento ou período conferido.
 */
import {
  REFUNDABLE_EXPENSE_KINDS,
  refundRole,
  refundSummary,
  type RefundRole,
} from '@/server/modules/reports/domain/refund'

import {
  REFUND_MATCH_WINDOW_DAYS,
  suggestRefundPairs,
  type DoubtReason,
  type MatchExpense,
} from '@/server/modules/reports/domain/refund-match'
import { LedgerError, type LedgerTxn } from '../domain/types'
import type { LedgerContext, LedgerDeps, LedgerReader, TxnListFilter } from './ports'
import { loadTxn } from './shared'
import { runInTransactionWithTx } from './unit-of-work'

const DAY_MS = 86_400_000
/** Janela da lista de gastos para escolher na tela e no conector. */
const TARGET_DAYS_BEFORE = 180
const TARGET_DAYS_AFTER = 30

export interface RefundLine {
  id: string
  date: Date
  /** Centavos assinados. */
  amount: number
  description: string
  accountId: string
  accountName: string
}

export interface LinkedRefundEntry extends RefundLine {
  role: RefundRole
}

export interface RefundLinks {
  /** Papel deste lançamento; `null` se não é estorno nem reembolso. */
  role: RefundRole | null
  /** É um gasto que aceita vínculo. */
  expense: boolean
  refundOf: RefundLine | null
  refunds: LinkedRefundEntry[]
  situation: 'estornado' | 'estornado-em-parte' | null
  returnedCents: number
  remainingCents: number
}

export interface LinkRefundResult {
  refundId: string
  expenseId: string
  /** O vínculo já existia: nada foi gravado. */
  alreadyLinked: boolean
  remainingCents: number
}

export interface SuggestRefundsInput {
  from?: Date
  to?: Date
  accountId?: string
}

export interface RefundSuggestions {
  pairs: Array<{ refund: RefundLine; expense: RefundLine }>
  doubtful: Array<{ refund: RefundLine; candidates: RefundLine[]; reason: DoubtReason }>
  unpaired: RefundLine[]
}

export interface ApplyRefundsInput extends SuggestRefundsInput {
  /** Ausente: todos os pares certos. */
  pairs?: Array<{ refundId: string; expenseId: string }>
  dryRun: boolean
}

export interface ApplyRefundsResult {
  dryRun: boolean
  linked: Array<{ refund: RefundLine; expense: RefundLine }>
  refused: Array<{ refundId: string; expenseId: string; message: string }>
}

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const brl = (cents: number) => money.format(cents / 100)
const invalid = (message: string, field: string) =>
  new LedgerError('LEDGER_INVALID_LINK', message, { field })

async function listAll(
  reader: LedgerReader,
  userId: string,
  filter: Omit<TxnListFilter, 'limit' | 'cursor'>,
): Promise<LedgerTxn[]> {
  const items: LedgerTxn[] = []
  let cursor: string | undefined
  do {
    const page = await reader.listTransactions(userId, {
      ...filter,
      limit: 500,
      ...(cursor ? { cursor } : {}),
    })
    items.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return items
}

/** Contas lidas uma vez por operação. */
function accountsOf(reader: LedgerReader, userId: string) {
  const cache = new Map<string, { type: string; name: string }>()
  return async (accountId: string) => {
    let found = cache.get(accountId)
    if (!found) {
      const account = await reader.findAccount(userId, accountId)
      found = { type: account?.type ?? 'CHECKING', name: account?.name ?? '' }
      cache.set(accountId, found)
    }
    return found
  }
}

type Accounts = ReturnType<typeof accountsOf>

const roleOf = async (accounts: Accounts, txn: LedgerTxn) =>
  refundRole({ ...txn, account: { type: (await accounts(txn.accountId)).type } })

const lineOf = async (accounts: Accounts, txn: LedgerTxn): Promise<RefundLine> => ({
  id: txn.id,
  date: txn.date,
  amount: txn.amount,
  description: txn.description,
  accountId: txn.accountId,
  accountName: (await accounts(txn.accountId)).name,
})

const isExpense = (txn: LedgerTxn) =>
  REFUNDABLE_EXPENSE_KINDS.includes(txn.kind) && txn.amount < 0 && txn.transferId === null

/** Estornos e reembolsos efetivados ligados ao gasto. */
async function linkedTo(
  reader: LedgerReader,
  accounts: Accounts,
  userId: string,
  expenseId: string,
): Promise<LinkedRefundEntry[]> {
  const entries: LinkedRefundEntry[] = []
  for (const txn of await listAll(reader, userId, { refundOfId: expenseId })) {
    const role = await roleOf(accounts, txn)
    if (role && txn.status !== 'PLANNED') {
      entries.push({ ...(await lineOf(accounts, txn)), role })
    }
  }
  return entries.sort((a, b) => a.date.getTime() - b.date.getTime())
}

/** Tudo o que já voltou, inclusive desconto de antecipação: é o que conta para o teto. */
async function returnedOf(
  reader: LedgerReader,
  userId: string,
  expenseId: string,
): Promise<number> {
  const rows = await listAll(reader, userId, { refundOfId: expenseId })
  return rows.reduce((sum, txn) => sum + Math.max(0, txn.amount), 0)
}

export async function getRefundLinks(
  deps: LedgerDeps,
  ctx: LedgerContext,
  id: string,
): Promise<RefundLinks> {
  const txn = await loadTxn(deps.repo, ctx.userId, id)
  const accounts = accountsOf(deps.repo, ctx.userId)
  const expense = isExpense(txn)
  const refunds = expense ? await linkedTo(deps.repo, accounts, ctx.userId, id) : []
  const original = txn.refundOfId ? await deps.repo.findTxn(ctx.userId, txn.refundOfId) : null
  const summary = expense ? refundSummary(txn.amount, refunds) : null
  return {
    role: await roleOf(accounts, txn),
    expense,
    refundOf: original ? await lineOf(accounts, original) : null,
    refunds,
    situation: summary?.situation ?? null,
    returnedCents: summary?.returnedCents ?? 0,
    remainingCents: summary?.remainingCents ?? (expense ? Math.abs(txn.amount) : 0),
  }
}

/** Liga um estorno ou reembolso a um gasto. Repetir a mesma ligação não faz nada. */
export function linkRefund(
  deps: LedgerDeps,
  ctx: LedgerContext,
  refundId: string,
  expenseId: string,
): Promise<LinkRefundResult> {
  if (refundId === expenseId) {
    return Promise.reject(invalid('Um lançamento não pode estornar a si mesmo.', 'expenseId'))
  }
  return runInTransactionWithTx(deps, ctx, async (uow, tx) => {
    // Trava os dois: a soma dos estornos do gasto não muda enquanto conferimos.
    await tx.lockTxns(ctx.userId, [refundId, expenseId])
    const refund = await loadTxn(tx, ctx.userId, refundId)
    const expense = await loadTxn(tx, ctx.userId, expenseId)
    const accounts = accountsOf(tx, ctx.userId)
    const role = await roleOf(accounts, refund)
    if (!role || refund.amount <= 0 || refund.status === 'PLANNED') {
      throw invalid(
        'Só um estorno ou reembolso já recebido pode ser vinculado a um gasto.',
        'refundId',
      )
    }
    if (!isExpense(expense) || expense.status === 'PLANNED') {
      throw invalid('Escolha um gasto já feito: compra, tarifa ou juros.', 'expenseId')
    }
    const already = await returnedOf(tx, ctx.userId, expenseId)
    if (refund.refundOfId === expenseId) {
      return {
        refundId,
        expenseId,
        alreadyLinked: true,
        remainingCents: Math.max(0, Math.abs(expense.amount) - already),
      }
    }
    if (refund.refundOfId) {
      throw invalid(
        'Este lançamento já está ligado a outro gasto: desvincule antes de escolher outro.',
        'refundId',
      )
    }
    if (role === 'estorno' && refund.accountId !== expense.accountId) {
      throw invalid(
        'O estorno precisa ser da mesma conta do gasto. Só reembolso de outra pessoa pode vir por outra conta.',
        'expenseId',
      )
    }
    const room = Math.max(0, Math.abs(expense.amount) - already)
    if (refund.amount > room) {
      throw invalid(
        `Passa do valor do gasto: ainda cabem ${brl(room)} e este lançamento é de ${brl(refund.amount)}.`,
        'expenseId',
      )
    }
    await uow.setTransactionLinks(refundId, { refundOfId: expenseId })
    return { refundId, expenseId, alreadyLinked: false, remainingCents: room - refund.amount }
  })
}

/** Tira o vínculo. O lançamento continua estorno pela própria regra. */
export function unlinkRefund(
  deps: LedgerDeps,
  ctx: LedgerContext,
  refundId: string,
): Promise<{ refundId: string; expenseId: string | null }> {
  return runInTransactionWithTx(deps, ctx, async (uow, tx) => {
    await tx.lockTxns(ctx.userId, [refundId])
    const refund = await loadTxn(tx, ctx.userId, refundId)
    if (refund.occurrenceKey?.startsWith('advance:')) {
      throw invalid('Desconto de antecipação de parcelas não se desvincula.', 'refundId')
    }
    const expenseId = refund.refundOfId
    if (expenseId) await uow.setTransactionLinks(refundId, { refundOfId: null })
    return { refundId, expenseId }
  })
}

/**
 * Gastos que aceitam este estorno ou reembolso: estorno na mesma conta, reembolso em qualquer
 * conta, com espaço para o valor, do mais recente ao mais antigo.
 */
export async function listRefundTargets(
  deps: LedgerDeps,
  ctx: LedgerContext,
  refundId: string,
  opts: { q?: string; limit?: number } = {},
): Promise<RefundLine[]> {
  const refund = await loadTxn(deps.repo, ctx.userId, refundId)
  const accounts = accountsOf(deps.repo, ctx.userId)
  const role = await roleOf(accounts, refund)
  if (!role || refund.amount <= 0) return []
  const at = refund.date.getTime()
  const rows = await listAll(deps.repo, ctx.userId, {
    from: new Date(at - TARGET_DAYS_BEFORE * DAY_MS),
    to: new Date(at + TARGET_DAYS_AFTER * DAY_MS),
    ...(role === 'estorno' ? { accountId: refund.accountId } : {}),
    ...(opts.q?.trim() ? { q: opts.q.trim() } : {}),
  })
  const found: RefundLine[] = []
  for (const txn of rows) {
    if (found.length >= (opts.limit ?? 30)) break
    if (!isExpense(txn) || txn.status === 'PLANNED' || txn.id === refundId) continue
    const room = Math.abs(txn.amount) - (await returnedOf(deps.repo, ctx.userId, txn.id))
    if (room >= refund.amount) found.push(await lineOf(accounts, txn))
  }
  return found
}

/** Só leitura: o que a rotina ligaria, o que ficaria para o dono e o que não tem par. */
export async function suggestRefundLinks(
  deps: LedgerDeps,
  ctx: LedgerContext,
  input: SuggestRefundsInput = {},
): Promise<RefundSuggestions> {
  const accounts = accountsOf(deps.repo, ctx.userId)
  const rows = await listAll(deps.repo, ctx.userId, {
    ...(input.from
      ? { from: new Date(input.from.getTime() - REFUND_MATCH_WINDOW_DAYS * DAY_MS) }
      : {}),
    ...(input.to ? { to: input.to } : {}),
    ...(input.accountId ? { accountId: input.accountId } : {}),
  })
  const byId = new Map(rows.map((txn) => [txn.id, txn]))
  const refunds: LedgerTxn[] = []
  for (const txn of rows) {
    if (txn.refundOfId || txn.status === 'PLANNED' || txn.amount <= 0) continue
    if (input.from && txn.date < input.from) continue
    // Reembolso de outra pessoa fica de fora: o dono escolhe o gasto.
    if ((await roleOf(accounts, txn)) === 'estorno') refunds.push(txn)
  }

  const wanted = new Set(refunds.map((txn) => `${txn.accountId}|${txn.amount}`))
  const expenses: MatchExpense[] = []
  for (const txn of rows) {
    if (!isExpense(txn) || txn.status === 'PLANNED') continue
    if (!wanted.has(`${txn.accountId}|${-txn.amount}`)) continue
    const remaining = -txn.amount - (await returnedOf(deps.repo, ctx.userId, txn.id))
    expenses.push({
      id: txn.id,
      accountId: txn.accountId,
      date: txn.date,
      amount: -txn.amount,
      remaining,
      descriptions: [txn.description, txn.rawDescription],
    })
  }

  const matches = suggestRefundPairs(
    refunds.map((txn) => ({
      id: txn.id,
      accountId: txn.accountId,
      date: txn.date,
      amount: txn.amount,
      descriptions: [txn.description, txn.rawDescription],
    })),
    expenses,
  )
  const line = (id: string) => lineOf(accounts, byId.get(id)!)
  return {
    pairs: await Promise.all(
      matches.pairs.map(async (pair) => ({
        refund: await line(pair.refundId),
        expense: await line(pair.expenseId),
      })),
    ),
    doubtful: await Promise.all(
      matches.doubtful.map(async (item) => ({
        refund: await line(item.refundId),
        candidates: await Promise.all(item.expenseIds.map(line)),
        reason: item.reason,
      })),
    ),
    unpaired: await Promise.all(matches.unpaired.map(line)),
  }
}

/**
 * Grava pares: os certos da sugestão ou os escolhidos pelo dono. Cada um na própria transação e
 * pelas mesmas validações do vínculo manual; reembolso de outra pessoa não passa por aqui.
 */
export async function applyRefundLinks(
  deps: LedgerDeps,
  ctx: LedgerContext,
  input: ApplyRefundsInput,
): Promise<ApplyRefundsResult> {
  const accounts = accountsOf(deps.repo, ctx.userId)
  const chosen =
    input.pairs ??
    (await suggestRefundLinks(deps, ctx, input)).pairs.map((pair) => ({
      refundId: pair.refund.id,
      expenseId: pair.expense.id,
    }))
  const result: ApplyRefundsResult = { dryRun: input.dryRun, linked: [], refused: [] }
  const planned = new Map<string, number>()
  const seen = new Set<string>()
  for (const { refundId, expenseId } of chosen) {
    try {
      const refund = await loadTxn(deps.repo, ctx.userId, refundId)
      const expense = await loadTxn(deps.repo, ctx.userId, expenseId)
      if ((await roleOf(accounts, refund)) === 'reembolso') {
        throw invalid(
          'Reembolso de outra pessoa não entra na rotina: use o vínculo individual.',
          'refundId',
        )
      }
      if (input.dryRun) {
        // A simulação confere o que o vínculo conferiria, somando os pares já aceitos.
        const before = planned.get(expenseId) ?? 0
        const room =
          Math.abs(expense.amount) - (await returnedOf(deps.repo, ctx.userId, expenseId)) - before
        if (
          seen.has(refundId) ||
          refund.refundOfId ||
          (await roleOf(accounts, refund)) === null ||
          !isExpense(expense) ||
          refund.accountId !== expense.accountId ||
          refund.amount > room
        ) {
          throw invalid('Este par não pode ser vinculado.', 'expenseId')
        }
        planned.set(expenseId, before + refund.amount)
        seen.add(refundId)
      } else {
        const linked = await linkRefund(deps, ctx, refundId, expenseId)
        if (linked.alreadyLinked) continue
      }
      result.linked.push({
        refund: await lineOf(accounts, refund),
        expense: await lineOf(accounts, expense),
      })
    } catch (error) {
      if (!(error instanceof LedgerError)) throw error
      result.refused.push({ refundId, expenseId, message: error.message })
    }
  }
  return result
}
