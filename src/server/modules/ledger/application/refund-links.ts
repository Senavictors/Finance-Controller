/**
 * Vínculo de estorno e reembolso com o gasto (FC2-EX-22). Estorno comum: um gasto, pelo mesmo
 * `refundOfId` da importação (FC2-EX-20). Reembolso: uma ou várias partes em
 * `refund_allocations`, com `refundOfId` nulo. Só o vínculo muda: valor, data, conta, tipo,
 * situação e saldo ficam como estão, inclusive em lançamento ou período conferido.
 */
import {
  REFUNDABLE_EXPENSE_KINDS,
  linkedCents,
  missingCents,
  pixOrigin,
  refundParts,
  refundRole,
  refundSummary,
  type PixOrigin,
  type RefundPart,
  type RefundRole,
} from '@/server/modules/reports/domain/refund'

import {
  REFUND_MATCH_WINDOW_DAYS,
  suggestCompanyPairs,
  suggestRefundPairs,
  suggestSameDayPairs,
  type CompanyDoubt,
  type CompanyReason,
  type DoubtReason,
  type MatchExpense,
} from '@/server/modules/reports/domain/refund-match'
import { LedgerError, type LedgerTxn } from '../domain/types'
import type { LedgerContext, LedgerDeps, LedgerReader, LedgerTx } from './ports'
import { linkedCentsOf, linkedToExpenses, listAll, occupiedCents } from './refund-linked'
import { loadTxn } from './shared'
import { runInTransactionWithTx, type LedgerUnitOfWork } from './unit-of-work'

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

export interface RefundTargetLine extends RefundLine {
  /** Quanto ainda cabe no gasto. */
  roomCents: number
  /** Valor sugerido para a parte. */
  suggestedCents: number
}

export interface RefundPartLine {
  expense: RefundLine
  amountCents: number
}

/** No gasto: `amount` é o valor da parte, não o do lançamento. */
export interface LinkedRefundEntry extends RefundLine {
  role: RefundRole
  totalCents: number
}

export interface RefundLinks {
  /** Papel deste lançamento; `null` se não é estorno nem reembolso. */
  role: RefundRole | null
  /** É um gasto que aceita vínculo. */
  expense: boolean
  /** Reembolso: aceita várias partes. */
  divisible: boolean
  /** O gasto ligado; no reembolso dividido, o mais antigo. */
  refundOf: RefundLine | null
  parts: RefundPartLine[]
  linkedCents: number
  /** Quanto do reembolso falta ligar; 0 nos demais. */
  missingCents: number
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
  /** Quanto ainda cabe no gasto. */
  remainingCents: number
  /** Valor ligado a este gasto. */
  amountCents: number
  /** Quanto do reembolso falta ligar. */
  missingCents: number
}

export interface SetRefundPartsResult {
  refundId: string
  alreadyLinked: boolean
  parts: RefundPart[]
  linkedCents: number
  missingCents: number
}

export interface UnlinkRefundResult {
  refundId: string
  /** Primeiro gasto desligado; `null` se não havia o que desligar. */
  expenseId: string | null
  expenseIds: string[]
}

export interface SuggestRefundsInput {
  from?: Date
  to?: Date
  accountId?: string
}

/** Reembolso com sobra: a rotina não liga sozinha. */
export interface OpenReimbursement {
  refund: RefundLine
  origin: PixOrigin
  linkedCents: number
  missingCents: number
}

export interface RefundSuggestions {
  pairs: Array<{ refund: RefundLine; expense: RefundLine }>
  doubtful: Array<{
    refund: RefundLine
    candidates: RefundLine[]
    reason: DoubtReason | CompanyDoubt
  }>
  /** Reembolso de empresa com par claro: só grava se vier em `pairs`. */
  companyPairs: Array<{ refund: RefundLine; expense: RefundLine; reason: CompanyReason }>
  unpaired: RefundLine[]
  openReimbursements: OpenReimbursement[]
}

export interface ApplyRefundsInput extends SuggestRefundsInput {
  /** Ausente: todos os pares certos de estorno comum (nunca os de empresa). */
  pairs?: Array<{ refundId: string; expenseId: string }>
  dryRun: boolean
}

export interface ApplyRefundsResult {
  dryRun: boolean
  linked: Array<{ refund: RefundLine; expense: RefundLine }>
  refused: Array<{ refundId: string; expenseId: string; message: string }>
  /** Só na simulação. */
  openReimbursements?: OpenReimbursement[]
  companyPairs?: RefundSuggestions['companyPairs']
}

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const brl = (cents: number) => money.format(cents / 100)
const invalid = (message: string, field: string) =>
  new LedgerError('LEDGER_INVALID_LINK', message, { field })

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

const roleOf = async (accounts: Accounts, txn: LedgerTxn, allocations: RefundPart[] = []) =>
  refundRole({ ...txn, allocations, account: { type: (await accounts(txn.accountId)).type } })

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

/** Gasto que o vínculo aceita: a mesma conferência para gravar, sugerir e simular. */
const acceptsRefund = (txn: LedgerTxn) => isExpense(txn) && txn.status !== 'PLANNED'

function assertTarget(expense: LedgerTxn): void {
  if (!acceptsRefund(expense)) {
    throw invalid('Escolha um gasto já feito: compra, tarifa ou juros.', 'expenseId')
  }
}

function assertRefund(refund: LedgerTxn, role: RefundRole | null): void {
  if (!role || refund.amount <= 0 || refund.status === 'PLANNED') {
    throw invalid(
      'Só um estorno ou reembolso já recebido pode ser vinculado a um gasto.',
      'refundId',
    )
  }
}

/** As partes atuais de um lançamento, lidas do banco e passadas pela leitura única. */
async function loadParts(reader: LedgerReader, userId: string, refund: LedgerTxn) {
  const allocations = await reader.listRefundAllocations(userId, { refundIds: [refund.id] })
  const original = refund.refundOfId ? await reader.findTxn(userId, refund.refundOfId) : null
  return {
    allocations,
    original,
    parts: refundParts({ ...refund, allocations }, original?.amount),
  }
}

export async function getRefundLinks(
  deps: LedgerDeps,
  ctx: LedgerContext,
  id: string,
): Promise<RefundLinks> {
  const txn = await loadTxn(deps.repo, ctx.userId, id)
  const accounts = accountsOf(deps.repo, ctx.userId)
  const expense = isExpense(txn)
  const { allocations, original, parts } = await loadParts(deps.repo, ctx.userId, txn)
  const role = await roleOf(accounts, txn, allocations)

  const refunds: LinkedRefundEntry[] = []
  if (expense) {
    const linked = (await linkedToExpenses(deps.repo, ctx.userId, [txn])).get(id) ?? []
    for (const { txn: refund, amountCents } of linked) {
      const itemRole = await roleOf(accounts, refund, [{ expenseId: id, amountCents }])
      if (itemRole && refund.status !== 'PLANNED') {
        refunds.push({
          ...(await lineOf(accounts, refund)),
          amount: amountCents,
          totalCents: refund.amount,
          role: itemRole,
        })
      }
    }
    refunds.sort((a, b) => a.date.getTime() - b.date.getTime())
  }

  const lines: RefundPartLine[] = []
  for (const part of parts) {
    const target = await deps.repo.findTxn(ctx.userId, part.expenseId)
    if (target) {
      lines.push({ expense: await lineOf(accounts, target), amountCents: part.amountCents })
    }
  }
  lines.sort(
    (a, b) =>
      a.expense.date.getTime() - b.expense.date.getTime() ||
      a.expense.id.localeCompare(b.expense.id),
  )

  const divisible = role === 'reembolso' || allocations.length > 0
  const summary = expense ? refundSummary(txn.amount, refunds) : null
  return {
    role,
    expense,
    divisible,
    refundOf: lines[0]?.expense ?? (original ? await lineOf(accounts, original) : null),
    parts: lines,
    linkedCents: linkedCents(parts),
    missingCents: divisible && txn.status !== 'PLANNED' ? missingCents(txn.amount, parts) : 0,
    refunds,
    situation: summary?.situation ?? null,
    returnedCents: summary?.returnedCents ?? 0,
    remainingCents: summary?.remainingCents ?? (expense ? Math.abs(txn.amount) : 0),
  }
}

/**
 * Trava o estorno e todos os gastos envolvidos de uma vez (ordem única, sem deadlock): a soma
 * ligada a cada gasto não muda enquanto conferimos. Devolve o estado relido depois da trava.
 */
async function lockRefund(
  tx: LedgerTx,
  userId: string,
  refundId: string,
  targetIds: readonly string[],
) {
  const peek = await loadTxn(tx, userId, refundId)
  const before = await tx.listRefundAllocations(userId, { refundIds: [refundId] })
  await tx.lockTxns(userId, [
    refundId,
    ...targetIds,
    ...before.map((item) => item.expenseId),
    ...(peek.refundOfId ? [peek.refundOfId] : []),
  ])
  const refund = await loadTxn(tx, userId, refundId)
  return { refund, ...(await loadParts(tx, userId, refund)) }
}

type Locked = Awaited<ReturnType<typeof lockRefund>>

/** Quanto cabe no gasto sem contar o que este mesmo reembolso já pôs nele. */
async function roomFor(tx: LedgerTx, userId: string, expense: LedgerTxn, refundId: string) {
  const linked = (await linkedToExpenses(tx, userId, [expense])).get(expense.id) ?? []
  const others = linked.filter((item) => item.txn.id !== refundId)
  return Math.max(0, Math.abs(expense.amount) - occupiedCents(others))
}

/** Grava o conjunto final de partes; o vínculo antigo por `refundOfId` passa para a tabela. */
async function writeParts(
  uow: LedgerUnitOfWork,
  tx: LedgerTx,
  userId: string,
  locked: Locked,
  next: readonly RefundPart[],
): Promise<void> {
  const { refund, allocations } = locked
  const stored = new Map(allocations.map((item) => [item.expenseId, item.amountCents]))
  const gone = allocations
    .filter((item) => !next.some((part) => part.expenseId === item.expenseId))
    .map((item) => item.expenseId)
  if (refund.refundOfId) await uow.setTransactionLinks(refund.id, { refundOfId: null })
  if (gone.length > 0) await tx.deleteRefundAllocations(userId, refund.id, gone)
  for (const part of next) {
    if (stored.get(part.expenseId) === part.amountCents) continue
    await tx.saveRefundAllocation(userId, { refundId: refund.id, ...part })
  }
}

/** Confere só o que muda: repetir o que já está gravado não grava nem falha. */
async function applyParts(
  uow: LedgerUnitOfWork,
  tx: LedgerTx,
  userId: string,
  locked: Locked,
  next: readonly RefundPart[],
): Promise<SetRefundPartsResult> {
  const { refund, parts: current } = locked
  const now = new Map(current.map((part) => [part.expenseId, part.amountCents]))
  const changed = next.filter((part) => now.get(part.expenseId) !== part.amountCents)
  const same = changed.length === 0 && next.length === current.length
  const result = {
    refundId: refund.id,
    alreadyLinked: same,
    parts: [...next],
    linkedCents: linkedCents(next),
    missingCents: missingCents(refund.amount, next),
  }
  if (same) return result

  for (const part of changed) {
    if (!Number.isSafeInteger(part.amountCents) || part.amountCents <= 0) {
      throw invalid('O valor de cada parte precisa ser maior que zero.', 'amountCents')
    }
    if (part.expenseId === refund.id) {
      throw invalid('Um lançamento não pode estornar a si mesmo.', 'expenseId')
    }
    const expense = await loadTxn(tx, userId, part.expenseId)
    assertTarget(expense)
    const room = await roomFor(tx, userId, expense, refund.id)
    const open = missingCents(
      refund.amount,
      current.filter((item) => item.expenseId !== part.expenseId),
    )
    if (part.amountCents > room) {
      throw invalid(
        `Passa do valor do gasto: ainda cabem ${brl(room)} neste gasto e faltam ligar ${brl(open)} do reembolso.`,
        'amountCents',
      )
    }
    if (linkedCents(next) > refund.amount) {
      throw invalid(
        `Passa do valor do reembolso: faltam ligar ${brl(open)} e ainda cabem ${brl(room)} neste gasto.`,
        'amountCents',
      )
    }
  }
  await writeParts(uow, tx, userId, locked, next)
  return result
}

const COMMON_NOT_DIVISIBLE =
  'Estorno comum é ligado inteiro a um só gasto: só reembolso de outra pessoa pode ser dividido.'

/** Estorno comum: um gasto, valor inteiro, só o `refundOfId`. */
async function linkCommon(
  uow: LedgerUnitOfWork,
  tx: LedgerTx,
  userId: string,
  refund: LedgerTxn,
  expenseId: string,
): Promise<LinkRefundResult> {
  const expense = await loadTxn(tx, userId, expenseId)
  assertTarget(expense)
  const already = await linkedCentsOf(tx, userId, expense)
  const base = { refundId: refund.id, expenseId, amountCents: refund.amount, missingCents: 0 }
  if (refund.refundOfId === expenseId) {
    return {
      ...base,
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
  if (refund.accountId !== expense.accountId) {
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
  await uow.setTransactionLinks(refund.id, { refundOfId: expenseId })
  return { ...base, alreadyLinked: false, remainingCents: room - refund.amount }
}

/**
 * Liga um estorno ou reembolso a um gasto. No reembolso, cria ou altera a parte deste gasto e
 * mantém as outras; sem `amountCents`, o máximo que cabe. Repetir não faz nada.
 */
export function linkRefund(
  deps: LedgerDeps,
  ctx: LedgerContext,
  refundId: string,
  expenseId: string,
  amountCents?: number,
): Promise<LinkRefundResult> {
  if (refundId === expenseId) {
    return Promise.reject(invalid('Um lançamento não pode estornar a si mesmo.', 'expenseId'))
  }
  return runInTransactionWithTx(deps, ctx, async (uow, tx) => {
    const locked = await lockRefund(tx, ctx.userId, refundId, [expenseId])
    const { refund, allocations, parts } = locked
    const role = await roleOf(accountsOf(tx, ctx.userId), refund, allocations)
    assertRefund(refund, role)
    if (role !== 'reembolso' && allocations.length === 0) {
      if (amountCents !== undefined && amountCents !== refund.amount) {
        throw invalid(COMMON_NOT_DIVISIBLE, 'amountCents')
      }
      return linkCommon(uow, tx, ctx.userId, refund, expenseId)
    }

    const expense = await loadTxn(tx, ctx.userId, expenseId)
    assertTarget(expense)
    const room = await roomFor(tx, ctx.userId, expense, refundId)
    const others = parts.filter((part) => part.expenseId !== expenseId)
    const open = missingCents(refund.amount, others)
    const value = amountCents ?? Math.min(room, open)
    if (amountCents === undefined && value <= 0) {
      throw invalid(
        `Nada a ligar: ainda cabem ${brl(room)} neste gasto e faltam ligar ${brl(open)} do reembolso.`,
        'expenseId',
      )
    }
    const result = await applyParts(uow, tx, ctx.userId, locked, [
      ...others,
      { expenseId, amountCents: value },
    ])
    return {
      refundId,
      expenseId,
      alreadyLinked: result.alreadyLinked,
      remainingCents: Math.max(0, room - value),
      amountCents: value,
      missingCents: result.missingCents,
    }
  })
}

/** Substitui o conjunto de partes de um reembolso. */
export function setRefundParts(
  deps: LedgerDeps,
  ctx: LedgerContext,
  refundId: string,
  next: readonly RefundPart[],
): Promise<SetRefundPartsResult> {
  const ids = next.map((part) => part.expenseId)
  if (next.length === 0 || new Set(ids).size !== ids.length) {
    return Promise.reject(invalid('Informe cada gasto uma vez, com o valor da parte.', 'partes'))
  }
  return runInTransactionWithTx(deps, ctx, async (uow, tx) => {
    const locked = await lockRefund(tx, ctx.userId, refundId, ids)
    const { refund, allocations } = locked
    const role = await roleOf(accountsOf(tx, ctx.userId), refund, allocations)
    assertRefund(refund, role)
    if (role !== 'reembolso' && allocations.length === 0) {
      if (next.length > 1 || next[0]!.amountCents !== refund.amount) {
        throw invalid(COMMON_NOT_DIVISIBLE, 'partes')
      }
      const linked = await linkCommon(uow, tx, ctx.userId, refund, next[0]!.expenseId)
      return {
        refundId,
        alreadyLinked: linked.alreadyLinked,
        parts: [...next],
        linkedCents: refund.amount,
        missingCents: 0,
      }
    }
    return applyParts(uow, tx, ctx.userId, locked, next)
  })
}

/**
 * Tira o vínculo: de um gasto só (`expenseId`) ou de todos. Sem vínculo, o lançamento só segue
 * como devolução se as tags ou a conta disserem (regra única); senão, volta a ser entrada comum.
 */
export function unlinkRefund(
  deps: LedgerDeps,
  ctx: LedgerContext,
  refundId: string,
  expenseId?: string,
): Promise<UnlinkRefundResult> {
  return runInTransactionWithTx(deps, ctx, async (uow, tx) => {
    const locked = await lockRefund(tx, ctx.userId, refundId, [])
    const { refund, parts } = locked
    if (refund.occurrenceKey?.startsWith('advance:')) {
      throw invalid('Desconto de antecipação de parcelas não se desvincula.', 'refundId')
    }
    const current = parts.map((part) => part.expenseId)
    const removed = expenseId ? current.filter((id) => id === expenseId) : current
    if (removed.length === 0 && (expenseId || !refund.refundOfId)) {
      return { refundId, expenseId: null, expenseIds: [] }
    }
    await writeParts(
      uow,
      tx,
      ctx.userId,
      // Sem partes a manter nem a migrar, só o que existe é apagado.
      locked,
      parts.filter((part) => !removed.includes(part.expenseId)),
    )
    const first = removed[0] ?? refund.refundOfId
    return { refundId, expenseId: first, expenseIds: removed }
  })
}

/**
 * Gastos que aceitam este estorno ou reembolso, do mais recente ao mais antigo: o estorno, na
 * mesma conta e cabendo inteiro; o reembolso, em qualquer conta com algum espaço.
 */
export async function listRefundTargets(
  deps: LedgerDeps,
  ctx: LedgerContext,
  refundId: string,
  opts: { q?: string; limit?: number } = {},
): Promise<RefundTargetLine[]> {
  const refund = await loadTxn(deps.repo, ctx.userId, refundId)
  const accounts = accountsOf(deps.repo, ctx.userId)
  const { allocations, parts } = await loadParts(deps.repo, ctx.userId, refund)
  const role = await roleOf(accounts, refund, allocations)
  if (!role || refund.amount <= 0) return []
  const divisible = role === 'reembolso' || allocations.length > 0
  const open = divisible ? missingCents(refund.amount, parts) : refund.amount
  if (open <= 0) return []
  const at = refund.date.getTime()
  const rows = await listAll(deps.repo, ctx.userId, {
    from: new Date(at - TARGET_DAYS_BEFORE * DAY_MS),
    to: new Date(at + TARGET_DAYS_AFTER * DAY_MS),
    ...(divisible ? {} : { accountId: refund.accountId }),
    ...(opts.q?.trim() ? { q: opts.q.trim() } : {}),
  })
  const taken = new Set(divisible ? parts.map((part) => part.expenseId) : [])
  const expenses = rows.filter(
    (txn) => acceptsRefund(txn) && txn.id !== refundId && !taken.has(txn.id),
  )
  const linked = await linkedToExpenses(deps.repo, ctx.userId, expenses)
  const found: RefundTargetLine[] = []
  for (const txn of expenses) {
    if (found.length >= (opts.limit ?? 30)) break
    const room = Math.abs(txn.amount) - occupiedCents(linked.get(txn.id))
    if (divisible ? room <= 0 : room < refund.amount) continue
    found.push({
      ...(await lineOf(accounts, txn)),
      roomCents: room,
      suggestedCents: Math.min(room, open),
    })
  }
  return found
}

/** Separa, das linhas lidas, os estornos comuns sem vínculo e os reembolsos com sobra. */
async function unlinkedRefunds(
  deps: LedgerDeps,
  ctx: LedgerContext,
  accounts: Accounts,
  rows: readonly LedgerTxn[],
  input: SuggestRefundsInput,
) {
  const received = rows.filter(
    (txn) => txn.status !== 'PLANNED' && txn.amount > 0 && !(input.from && txn.date < input.from),
  )
  const allocations = await deps.repo.listRefundAllocations(ctx.userId, {
    refundIds: received.map((txn) => txn.id),
  })
  const byId = new Map(rows.map((txn) => [txn.id, txn]))
  const common: LedgerTxn[] = []
  const open: OpenReimbursement[] = []
  /** Reembolsos de empresa ainda sem gasto nenhum: entram na sugestão de pares. */
  const company: LedgerTxn[] = []
  /** Sem origem clara e sem gasto nenhum: só pareiam com a mesma contraparte no mesmo dia. */
  const unclear: LedgerTxn[] = []
  for (const txn of received) {
    const own = allocations.filter((item) => item.refundId === txn.id)
    const role = await roleOf(accounts, txn, own)
    if (role === 'estorno' && !txn.refundOfId && own.length === 0) common.push(txn)
    if (role !== 'reembolso') continue
    const original = txn.refundOfId
      ? (byId.get(txn.refundOfId) ?? (await deps.repo.findTxn(ctx.userId, txn.refundOfId)))
      : null
    const parts = refundParts({ ...txn, allocations: own }, original?.amount)
    const missing = missingCents(txn.amount, parts)
    if (missing > 0) {
      const origin = pixOrigin(txn)
      if (origin === 'empresa' && parts.length === 0) company.push(txn)
      if (origin === 'indefinido' && parts.length === 0) unclear.push(txn)
      open.push({
        origin,
        refund: await lineOf(accounts, txn),
        linkedCents: linkedCents(parts),
        missingCents: missing,
      })
    }
  }
  return { common, open, company, unclear }
}

const rowsFor = (deps: LedgerDeps, ctx: LedgerContext, input: SuggestRefundsInput) =>
  listAll(deps.repo, ctx.userId, {
    ...(input.from
      ? { from: new Date(input.from.getTime() - REFUND_MATCH_WINDOW_DAYS * DAY_MS) }
      : {}),
    ...(input.to ? { to: input.to } : {}),
    ...(input.accountId ? { accountId: input.accountId } : {}),
  })

/** Só leitura: o que a rotina ligaria, o que ficaria para o dono e o que não tem par. */
export async function suggestRefundLinks(
  deps: LedgerDeps,
  ctx: LedgerContext,
  input: SuggestRefundsInput = {},
): Promise<RefundSuggestions> {
  const accounts = accountsOf(deps.repo, ctx.userId)
  const rows = await rowsFor(deps, ctx, input)
  const byId = new Map(rows.map((txn) => [txn.id, txn]))
  // Reembolso de pessoa fica de fora: o dono escolhe o gasto.
  const {
    common: refunds,
    open,
    company,
    unclear,
  } = await unlinkedRefunds(deps, ctx, accounts, rows, input)

  const wanted = new Set(refunds.map((txn) => `${txn.accountId}|${txn.amount}`))
  const candidates = rows.filter(
    (txn) => acceptsRefund(txn) && wanted.has(`${txn.accountId}|${-txn.amount}`),
  )
  const expenses = await matchExpenses(deps, ctx, candidates)
  const matches = suggestRefundPairs(refunds.map(matchSide), expenses)

  // O Pix da empresa cai numa conta e o gasto pode estar em outra: procura em todas.
  const everywhere =
    company.length > 0 && input.accountId
      ? await rowsFor(deps, ctx, { ...input, accountId: undefined })
      : rows
  for (const txn of everywhere) byId.set(txn.id, txn)
  const values = new Set(company.map((txn) => txn.amount))
  const taken = new Set(matches.pairs.map((pair) => pair.expenseId))
  const fromCompany = suggestCompanyPairs(
    company.map(matchSide),
    await matchExpenses(
      deps,
      ctx,
      everywhere.filter(
        (txn) => acceptsRefund(txn) && values.has(-txn.amount) && !taken.has(txn.id),
      ),
    ),
  )

  // Gasto em disputa (candidato de qualquer dúvida) também não se oferece a outro reembolso.
  const contested = new Set(
    [...matches.doubtful, ...fromCompany.doubtful].flatMap((item) => item.expenseIds),
  )
  const companyPairs = fromCompany.pairs.filter((pair) => !contested.has(pair.expenseId))

  // Um gasto só entra numa sugestão: as de cima têm a preferência.
  for (const pair of companyPairs) taken.add(pair.expenseId)
  const sameValues = new Set(unclear.map((txn) => `${txn.accountId}|${txn.amount}`))
  const sameDay = suggestSameDayPairs(
    unclear.map(matchSide),
    await matchExpenses(
      deps,
      ctx,
      rows.filter((txn) => acceptsRefund(txn) && sameValues.has(`${txn.accountId}|${-txn.amount}`)),
    ),
  ).filter((pair) => !taken.has(pair.expenseId) && !contested.has(pair.expenseId))

  const line = (id: string) => lineOf(accounts, byId.get(id)!)
  const pairLines = async (pair: { refundId: string; expenseId: string }) => ({
    refund: await line(pair.refundId),
    expense: await line(pair.expenseId),
  })
  return {
    openReimbursements: open,
    pairs: await Promise.all(matches.pairs.map(pairLines)),
    companyPairs: await Promise.all(
      [...companyPairs, ...sameDay].map(async (pair) => ({
        ...(await pairLines(pair)),
        reason: pair.reason,
      })),
    ),
    doubtful: await Promise.all(
      [...matches.doubtful, ...fromCompany.doubtful].map(async (item) => ({
        refund: await line(item.refundId),
        candidates: await Promise.all(item.expenseIds.map(line)),
        reason: item.reason,
      })),
    ),
    unpaired: await Promise.all([...matches.unpaired, ...fromCompany.unpaired].map(line)),
  }
}

const matchSide = (txn: LedgerTxn) => ({
  id: txn.id,
  accountId: txn.accountId,
  date: txn.date,
  amount: txn.amount,
  descriptions: [txn.description, txn.rawDescription],
})

/** Os gastos candidatos com o que ainda cabe em cada um. */
async function matchExpenses(
  deps: LedgerDeps,
  ctx: LedgerContext,
  candidates: readonly LedgerTxn[],
): Promise<MatchExpense[]> {
  const linked = await linkedToExpenses(deps.repo, ctx.userId, candidates)
  return candidates.map((txn) => ({
    ...matchSide(txn),
    amount: -txn.amount,
    remaining: -txn.amount - occupiedCents(linked.get(txn.id)),
  }))
}

/**
 * Grava pares: os certos da sugestão ou os escolhidos pelo dono. Cada um na própria transação e
 * pelas mesmas validações do vínculo manual. Reembolso só passa por aqui se vier em `pairs` e for
 * de empresa (pelo prefixo, ou o par de mesma contraparte que a rotina sugere); grava como parte,
 * pelo valor inteiro.
 */
export async function applyRefundLinks(
  deps: LedgerDeps,
  ctx: LedgerContext,
  input: ApplyRefundsInput,
): Promise<ApplyRefundsResult> {
  const accounts = accountsOf(deps.repo, ctx.userId)
  const suggested = await suggestRefundLinks(deps, ctx, input)
  const chosen =
    input.pairs ??
    suggested.pairs.map((pair) => ({ refundId: pair.refund.id, expenseId: pair.expense.id }))
  const result: ApplyRefundsResult = {
    dryRun: input.dryRun,
    linked: [],
    refused: [],
    ...(input.dryRun
      ? {
          openReimbursements: suggested.openReimbursements,
          companyPairs: suggested.companyPairs,
        }
      : {}),
  }
  const planned = new Map<string, number>()
  const seen = new Set<string>()
  for (const { refundId, expenseId } of chosen) {
    try {
      const refund = await loadTxn(deps.repo, ctx.userId, refundId)
      const expense = await loadTxn(deps.repo, ctx.userId, expenseId)
      const { allocations } = await loadParts(deps.repo, ctx.userId, refund)
      const role = await roleOf(accounts, refund, allocations)
      // Sem `pairs`, `chosen` só tem estorno comum: par de empresa exige aprovação.
      const origin = pixOrigin(refund)
      // Sem prefixo, só o par sugerido; ou o que já está gravado, para poder repetir.
      const company =
        role === 'reembolso' &&
        (origin === 'empresa' ||
          (origin === 'indefinido' &&
            (suggested.companyPairs.some(
              (pair) => pair.refund.id === refundId && pair.expense.id === expenseId,
            ) ||
              allocations.some(
                (part) => part.expenseId === expenseId && part.amountCents === refund.amount,
              ))))
      if (role === 'reembolso' && !company) {
        throw invalid(
          'Reembolso de pessoa ou sem origem clara não entra na rotina: use o vínculo individual.',
          'refundId',
        )
      }
      if (input.dryRun) {
        // A simulação confere o que o vínculo conferiria, somando os pares já aceitos.
        assertRefund(refund, role)
        assertTarget(expense)
        const before = planned.get(expenseId) ?? 0
        const room =
          Math.abs(expense.amount) - (await linkedCentsOf(deps.repo, ctx.userId, expense)) - before
        if (
          seen.has(refundId) ||
          refund.refundOfId ||
          allocations.length > 0 ||
          (!company && refund.accountId !== expense.accountId) ||
          refund.amount > room
        ) {
          throw invalid('Este par não pode ser vinculado.', 'expenseId')
        }
        planned.set(expenseId, before + refund.amount)
        seen.add(refundId)
      } else {
        const value = company ? refund.amount : undefined
        const linked = await linkRefund(deps, ctx, refundId, expenseId, value)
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

export interface ExpenseRefundSummary {
  situation: 'estornado' | 'estornado-em-parte'
  returnedCents: number
  remainingCents: number
}

/** Situação de estorno de vários gastos de uma vez (lista de compras do cartão). */
export async function summarizeRefunds(
  deps: LedgerDeps,
  ctx: LedgerContext,
  txns: readonly LedgerTxn[],
): Promise<Map<string, ExpenseRefundSummary>> {
  const accounts = accountsOf(deps.repo, ctx.userId)
  const expenses = txns.filter(isExpense)
  const linked = await linkedToExpenses(deps.repo, ctx.userId, expenses)
  const result = new Map<string, ExpenseRefundSummary>()
  for (const expense of expenses) {
    const refunds: Array<{ amount: number }> = []
    for (const { txn, amountCents } of linked.get(expense.id) ?? []) {
      const role = await roleOf(accounts, txn, [{ expenseId: expense.id, amountCents }])
      if (role && txn.status !== 'PLANNED') refunds.push({ amount: amountCents })
    }
    const summary = refundSummary(expense.amount, refunds)
    if (summary) result.set(expense.id, summary)
  }
  return result
}
