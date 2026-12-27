/**
 * Casos de uso do Inbox de revisão (FC2-F4-05): fila, resumo, resolver, adiar e marcar em lote.
 * Lançamentos só são gravados pelo ledger.
 */
import type { LedgerTxn, TxnListFilter } from '@/server/modules/ledger'
import { normalizeMerchantKey } from '@/server/modules/merchants/domain/normalize-merchant'
import { isAwaitingRealCharge, matchPlanned } from '@/server/modules/recurring'
import { refundRole } from '@/server/modules/reports/domain/refund'
import { DEFAULT_AMOUNT_TOLERANCE_PCT } from '@/server/modules/recurring/domain/match-planned'
import { DEFAULT_DAY_TOLERANCE } from '@/server/modules/recurring/domain/outstanding'
import { merchantKeyOf } from '@/server/modules/rules'
import { isGenericMerchantKey, specificPartOf } from '@/server/modules/rules/domain/generic-key'
import { assessRuleBreadth, type RuleBreadth } from '@/server/modules/rules/domain/rule-breadth'

import {
  DUPLICATE_DAY_WINDOW,
  REVIEW_REASONS,
  categoryTypeFor,
  findDuplicates,
  isBalanceAdjustment,
  needsCategory,
  pickSuggestions,
  sortQueue,
  type ReviewItem,
  type ReviewReason,
  type ReviewSuggestion,
} from '../domain/queue'
import type { ReviewCategory, ReviewDeps } from './ports'

export type ReviewErrorCode = 'REVIEW_NOT_FOUND' | 'REVIEW_INVALID'

export class ReviewError extends Error {
  constructor(
    readonly code: ReviewErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'ReviewError'
  }
}

export const BATCH_LIMIT = 200

export interface ResolveInput {
  id: string
  /** Sem categoria informada, `acceptSuggestion` usa a primeira sugestão. */
  categoryId?: string
  acceptSuggestion?: boolean
  /** Cria ou atualiza a regra "este estabelecimento vai para esta categoria". */
  alwaysForMerchant?: boolean
}

export interface ResolveResult {
  id: string
  categoryId: string | null
  reviewed: boolean
  rule: 'CREATED' | 'UPDATED' | null
  /** Condição da regra criada ou atualizada, legível. */
  ruleCondition: string | null
  /** Por que a regra pedida não foi criada. */
  warning: string | null
}

export const GENERIC_RULE_WARNING =
  'Não criei regra: descrição genérica demais. A categoria ficou só neste lançamento.'

export const broadRuleWarning = (breadth: RuleBreadth) =>
  `Não criei regra: ela também pegaria ${breadth.transactions} lançamentos de ${breadth.counterparts} descrições diferentes, como ${breadth.examples
    .map((example) => `"${example.slice(0, 60)}"`)
    .join(', ')}. A categoria ficou só neste lançamento.`

/** Quanto do histórico a guarda de amplitude examina. */
const BREADTH_WINDOW_DAYS = 365

export interface BatchResult {
  reviewed: string[]
  categorized: string[]
  skipped: Array<{ id: string; reason: string }>
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10)
const noon = (day: string) => new Date(`${day}T12:00:00.000Z`)
const DAY_MS = 86_400_000
const POSTED = ['PENDING', 'CLEARED', 'RECONCILED'] as const
const rawOf = (txn: LedgerTxn) => txn.rawDescription ?? txn.description
const BLOCKING: readonly ReviewReason[] = [
  'MATCH_AMBIGUO',
  'POSSIVEL_TRANSFERENCIA',
  'POSSIVEL_DUPLICADO',
]

export function createReviewService(deps: ReviewDeps) {
  async function listAll(
    userId: string,
    filter: Omit<TxnListFilter, 'limit' | 'cursor'>,
  ): Promise<LedgerTxn[]> {
    const items: LedgerTxn[] = []
    let cursor: string | undefined
    do {
      const page = await deps.ledger.listTransactions(
        { userId },
        { ...filter, limit: 100, ...(cursor ? { cursor } : {}) },
      )
      items.push(...page.items)
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return items
  }

  /** Fila e adiados: o banco filtra `NEEDS_REVIEW`, sem ler o histórico. */
  async function waitingTxns(userId: string) {
    const [queued, snoozes] = await Promise.all([
      listAll(userId, { review: 'NEEDS_REVIEW', status: POSTED }),
      deps.ledger.listReviewSnoozes({ userId }),
    ])
    const today = deps.today()
    const waiting = queued.filter((t) => !isBalanceAdjustment(t))
    const pending = waiting.filter((t) => {
      const until = snoozes.get(t.id)
      return !until || isoDay(until) <= today
    })
    return { pending, snoozed: waiting.length - pending.length }
  }

  /** Lançamentos dos dias próximos aos pendentes (previstos a casar e possíveis duplicados). */
  function neighbors(userId: string, pending: readonly LedgerTxn[]) {
    const window = Math.max(DEFAULT_DAY_TOLERANCE, DUPLICATE_DAY_WINDOW)
    const days = new Set<number>()
    for (const txn of pending) {
      for (let offset = -window; offset <= window; offset++) {
        days.add(txn.date.getTime() + offset * DAY_MS)
      }
    }
    return listAll(userId, { dates: [...days].map((time) => new Date(time)) })
  }

  async function suggestionsFor(
    userId: string,
    pending: readonly LedgerTxn[],
    categories: readonly ReviewCategory[],
  ): Promise<Map<string, ReviewSuggestion[]>> {
    const targets = pending.filter(needsCategory)
    if (targets.length === 0) return new Map()
    const [rules, outcomes, memory] = await Promise.all([
      deps.rules.listRules(userId),
      deps.rules.classify(
        userId,
        targets.map((t) => ({
          description: rawOf(t),
          amountCents: t.amount,
          accountId: t.accountId,
          kind: t.kind,
        })),
      ),
      deps.merchants.memory(userId, deps.today()),
    ])
    const byKey = new Map(memory.merchants.map((m) => [m.key, m]))
    const usable = new Map(categories.filter((c) => !c.isArchived).map((c) => [c.id, c]))

    return new Map(
      targets.map((txn, index) => {
        const candidates: ReviewSuggestion[] = []
        const push = (
          categoryId: string | null | undefined,
          source: ReviewSuggestion['source'],
          explain: (name: string) => string,
        ) => {
          const category = categoryId ? usable.get(categoryId) : undefined
          if (!category || category.type !== categoryTypeFor(txn.kind)) return
          candidates.push({
            categoryId: category.id,
            categoryName: category.name,
            source,
            explanation: explain(category.name),
          })
        }
        const outcome = outcomes[index]!
        const rule = rules.find((r) => r.id === outcome.categoryRuleId)
        if (rule) {
          const learned = rule.origin === 'LEARNED'
          push(outcome.patch.categoryId, learned ? 'RULE_LEARNED' : 'RULE_USER', (name) =>
            learned ? `Aprendido: você costuma usar ${name}` : `Regra: ${rule.name}`,
          )
        }
        const merchant =
          byKey.get(merchantKeyOf(rawOf(txn))) ?? byKey.get(normalizeMerchantKey(txn.description))
        push(
          merchant?.defaultCategoryId,
          'MERCHANT_DEFAULT',
          (name) => `${merchant!.name} costuma ir para ${name}`,
        )
        push(
          merchant?.recentCategoryIds[0],
          'MERCHANT_RECENT',
          () => `Última categoria de ${merchant!.name}`,
        )
        return [txn.id, pickSuggestions(candidates)] as const
      }),
    )
  }

  async function buildQueue(userId: string): Promise<{ items: ReviewItem[]; snoozed: number }> {
    const [{ pending, snoozed }, categories, accounts] = await Promise.all([
      waitingTxns(userId),
      deps.categories.listByUser(userId),
      deps.accounts.list(userId),
    ])
    if (pending.length === 0) return { items: [], snoozed }

    const times = pending.map((t) => t.date.getTime())
    const [txns, suggestions, transfers] = await Promise.all([
      neighbors(userId, pending),
      suggestionsFor(userId, pending, categories),
      deps.transferCandidates(userId, {
        from: new Date(Math.min(...times) - 2 * DAY_MS),
        to: new Date(Math.max(...times) + 2 * DAY_MS),
      }),
    ])
    const planned = txns.filter((t) => t.status === 'PLANNED' || isAwaitingRealCharge(t))
    const accountNames = new Map(accounts.map((a) => [a.id, a.name]))
    const accountTypes = new Map(accounts.map((a) => [a.id, a.type ?? 'CHECKING']))
    const categoryNames = new Map(categories.map((c) => [c.id, c.name]))
    const keyOf = (t: LedgerTxn) => merchantKeyOf(rawOf(t))

    const items = pending.map((txn): ReviewItem => {
      const matches = plannedMatches(txn, planned)
      const duplicateIds = txn.transferId ? [] : findDuplicates(txn, txns, keyOf)
      const reasons: ReviewReason[] = []
      if (needsCategory(txn)) reasons.push('SEM_CATEGORIA')
      if (matches.length > 0) reasons.push('MATCH_AMBIGUO')
      if (transfers.has(txn.id)) reasons.push('POSSIVEL_TRANSFERENCIA')
      if (duplicateIds.length > 0) reasons.push('POSSIVEL_DUPLICADO')
      if (reasons.length === 0) reasons.push('A_CONFIRMAR')
      return {
        id: txn.id,
        date: isoDay(txn.date),
        amount: txn.amount,
        description: txn.description,
        rawDescription: txn.rawDescription,
        accountId: txn.accountId,
        accountName: accountNames.get(txn.accountId) ?? '',
        kind: txn.kind,
        role: refundRole({
          ...txn,
          account: { type: accountTypes.get(txn.accountId) ?? 'CHECKING' },
        }),
        categoryId: txn.categoryId,
        categoryName: txn.categoryId ? (categoryNames.get(txn.categoryId) ?? null) : null,
        reasons,
        suggestions: suggestions.get(txn.id) ?? [],
        plannedMatches: matches,
        duplicateIds,
      }
    })
    return { items: sortQueue(items), snoozed }
  }

  /** Chave ampla demais vira `rawDescription contains <contraparte>`, ou nenhuma regra. */
  function ruleConditionFor(raw: string) {
    const key = merchantKeyOf(raw)
    if (key && !isGenericMerchantKey(key)) {
      return { field: 'merchantKey', op: 'equals', value: key } as const
    }
    const part = specificPartOf(raw)
    return part ? ({ field: 'rawDescription', op: 'contains', value: part } as const) : null
  }

  /** Descrições dos últimos 12 meses que uma regra desta categoria alcançaria. */
  async function descriptionsFor(userId: string, type: ReviewCategory['type']) {
    const from = new Date(noon(deps.today()).getTime() - BREADTH_WINDOW_DAYS * DAY_MS)
    const txns = await listAll(userId, { from, status: POSTED })
    return txns
      .filter((t) => t.kind !== 'TRANSFER' && t.kind !== 'CARD_PAYMENT')
      .filter((t) => categoryTypeFor(t.kind) === type)
      .map(rawOf)
  }

  async function saveRule(
    userId: string,
    description: string,
    raw: string,
    category: ReviewCategory,
  ) {
    const conditions = ruleConditionFor(raw)
    if (!conditions) return { rule: null, ruleCondition: null, warning: GENERIC_RULE_WARNING }
    const descriptions = await descriptionsFor(userId, category.type)
    const breadth = assessRuleBreadth(conditions, raw, descriptions)
    if (breadth.tooBroad) {
      return { rule: null, ruleCondition: null, warning: broadRuleWarning(breadth) }
    }
    const ruleCondition =
      conditions.field === 'merchantKey'
        ? `estabelecimento igual a "${conditions.value}"`
        : `descrição contém "${conditions.value}"`
    const actions = [{ type: 'setCategory', categoryId: category.id }]
    const existing = (await deps.rules.listRules(userId)).find(
      (rule) =>
        rule.origin === 'USER' && JSON.stringify(rule.conditions) === JSON.stringify(conditions),
    )
    if (existing) {
      await deps.rules.updateRule(userId, existing.id, { actions, isActive: true })
      return { rule: 'UPDATED' as const, ruleCondition, warning: null }
    }
    await deps.rules.createRule(userId, {
      name: `${description} -> ${category.name}`.slice(0, 80),
      conditions,
      actions,
    })
    return { rule: 'CREATED' as const, ruleCondition, warning: null }
  }

  /** Grava categoria (se houver) e marca revisado, numa transação só. */
  async function apply(
    userId: string,
    id: string,
    choice: { categoryId?: string; source?: 'USER' | 'RULE' | 'MERCHANT' },
  ) {
    return deps.ledger.runInTransaction({ userId }, async (uow) => {
      const txn = await uow.findTransaction(id)
      if (!txn || txn.review !== 'NEEDS_REVIEW') {
        throw new ReviewError('REVIEW_NOT_FOUND', 'Este lançamento não está na fila de revisão.')
      }
      const categoryId = choice.categoryId ?? txn.categoryId
      if (choice.categoryId && choice.categoryId !== txn.categoryId) {
        await uow.updateTransaction(id, { categoryId: choice.categoryId })
        await uow.setTransactionLinks(id, { categorySource: choice.source ?? 'USER' })
      }
      await uow.setReviewState(id, { review: 'REVIEWED' })
      return { txn, categoryId, changed: categoryId !== txn.categoryId }
    })
  }

  /** Cache de merchant: falhar aqui não desfaz a revisão. */
  async function learn(userId: string, merchantId: string | null) {
    if (!merchantId) return
    try {
      await deps.merchants.refresh(userId, merchantId)
    } catch (error) {
      console.error('[review] memória não atualizada:', (error as Error).name)
    }
  }

  async function findCategory(userId: string, categoryId: string) {
    const category = (await deps.categories.listByUser(userId)).find(
      (c) => c.id === categoryId && !c.isArchived,
    )
    if (!category) throw new ReviewError('REVIEW_INVALID', 'Categoria não encontrada ou arquivada.')
    return category
  }

  return {
    listReviewQueue: buildQueue,

    /** Contador do segmento "Inbox": sem sugestões nem detecções. */
    async pendingCount(userId: string): Promise<number> {
      return (await waitingTxns(userId)).pending.length
    },

    async reviewSummary(userId: string) {
      const { items, snoozed } = await buildQueue(userId)
      const byReason = Object.fromEntries(
        REVIEW_REASONS.map((reason) => [
          reason,
          items.filter((item) => item.reasons.includes(reason)).length,
        ]),
      ) as Record<ReviewReason, number>
      return { total: items.length, snoozed, byReason }
    },

    async resolveReviewItem(userId: string, input: ResolveInput): Promise<ResolveResult> {
      const item = (await buildQueue(userId)).items.find((i) => i.id === input.id)
      if (!item) {
        throw new ReviewError('REVIEW_NOT_FOUND', 'Este lançamento não está na fila de revisão.')
      }
      let choice: { categoryId?: string; source?: 'USER' | 'RULE' | 'MERCHANT' } = {}
      if (input.categoryId) {
        choice = { categoryId: input.categoryId, source: 'USER' }
      } else if (input.acceptSuggestion && item.suggestions[0]) {
        const [first] = item.suggestions
        choice = {
          categoryId: first!.categoryId,
          source: first!.source.startsWith('RULE') ? 'RULE' : 'MERCHANT',
        }
      }
      const categoryId = choice.categoryId ?? item.categoryId
      if (!categoryId && item.reasons.includes('SEM_CATEGORIA')) {
        throw new ReviewError('REVIEW_INVALID', 'Escolha uma categoria.')
      }
      const category = categoryId ? await findCategory(userId, categoryId) : null
      if (choice.categoryId && category && category.type !== categoryTypeFor(item.kind)) {
        throw new ReviewError('REVIEW_INVALID', 'A categoria é de outro tipo (receita x despesa).')
      }
      // A regra vem antes: se falhar, o item continua na fila e o erro chega ao chamador.
      const saved =
        input.alwaysForMerchant && category
          ? await saveRule(
              userId,
              item.description,
              item.rawDescription ?? item.description,
              category,
            )
          : { rule: null, ruleCondition: null, warning: null }
      const done = await apply(userId, input.id, choice)
      await learn(userId, done.txn.merchantId)
      return { id: input.id, categoryId: done.categoryId, reviewed: true, ...saved }
    },

    /**
     * Lote: só itens sem pendência de match, transferência ou duplicado. Com
     * `acceptSuggestions`, os sem categoria recebem a sugestão de regra ou memória.
     */
    async markReviewed(
      userId: string,
      input: { ids: readonly string[]; acceptSuggestions?: boolean },
    ): Promise<BatchResult> {
      const ids = [...new Set(input.ids)]
      if (ids.length > BATCH_LIMIT) {
        throw new ReviewError('REVIEW_INVALID', `No máximo ${BATCH_LIMIT} por vez.`)
      }
      const queue = new Map((await buildQueue(userId)).items.map((i) => [i.id, i]))
      const result: BatchResult = { reviewed: [], categorized: [], skipped: [] }
      const skip = (id: string, reason: string) => result.skipped.push({ id, reason })
      for (const id of ids) {
        const item = queue.get(id)
        if (!item) {
          skip(id, 'Não está na fila.')
          continue
        }
        if (item.reasons.some((r) => BLOCKING.includes(r))) {
          skip(id, 'Precisa de decisão individual.')
          continue
        }
        const suggestion = input.acceptSuggestions ? item.suggestions[0] : undefined
        if (item.reasons.includes('SEM_CATEGORIA') && !suggestion) {
          skip(id, 'Sem categoria.')
          continue
        }
        const done = await apply(
          userId,
          id,
          suggestion
            ? {
                categoryId: suggestion.categoryId,
                source: suggestion.source.startsWith('RULE') ? 'RULE' : 'MERCHANT',
              }
            : {},
        )
        if (done.changed) result.categorized.push(id)
        result.reviewed.push(id)
        await learn(userId, done.txn.merchantId)
      }
      return result
    },

    /** Tira da fila até a data (padrão: amanhã). */
    async snoozeReviewItem(userId: string, input: { id: string; until?: string }) {
      const today = deps.today()
      const until = input.until ?? isoDay(new Date(noon(today).getTime() + DAY_MS))
      if (until <= today) {
        throw new ReviewError('REVIEW_INVALID', 'Adie para uma data futura.')
      }
      await deps.ledger.runInTransaction({ userId }, async (uow) => {
        const txn = await uow.findTransaction(input.id)
        if (!txn || txn.review !== 'NEEDS_REVIEW') {
          throw new ReviewError('REVIEW_NOT_FOUND', 'Este lançamento não está na fila de revisão.')
        }
        await uow.setReviewState(input.id, { snoozedUntil: noon(until) })
      })
      return { id: input.id, until }
    },
  }

  function plannedMatches(txn: LedgerTxn, planned: readonly LedgerTxn[]) {
    if (txn.seriesId !== null || txn.transferId !== null) return []
    const byId = new Map(planned.map((p) => [p.id, p]))
    const decision = matchPlanned(
      {
        id: txn.id,
        accountId: txn.accountId,
        date: isoDay(txn.date),
        amount: txn.amount,
        description: txn.description,
        merchantId: txn.merchantId,
      },
      planned.map((p) => ({
        id: p.id,
        accountId: p.accountId,
        date: isoDay(p.date),
        amount: p.amount,
        name: p.description,
        merchantId: p.merchantId,
        dayTolerance: DEFAULT_DAY_TOLERANCE,
        amountTolerancePct: DEFAULT_AMOUNT_TOLERANCE_PCT,
      })),
    )
    return decision.candidates.map((c) => {
      const p = byId.get(c.id)!
      return { id: p.id, description: p.description, date: isoDay(p.date), amount: p.amount }
    })
  }
}

export type ReviewService = ReturnType<typeof createReviewService>
