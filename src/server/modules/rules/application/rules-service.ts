/** Casos de uso das regras de categorização (FC2-F4-03): CRUD, prévia, lote e retroativo. */
import { z } from 'zod'

import type { LedgerTxn } from '@/server/modules/ledger'
import { cleanBankDescription } from '@/server/modules/merchants/domain/clean-bank-description'
import { normalizeMerchantKey } from '@/server/modules/merchants/domain/normalize-merchant'

import { runRules } from '../domain/engine'
import {
  MAX_ACTIVE_RULES,
  actionSchema,
  conditionSchema,
  ruleDraftSchema,
  type EngineRule,
  type RuleDraft,
  type RuleInput,
  type RuleOutcome,
} from '../domain/types'
import type { RuleCategoryRef, RuleRecord, RuleTxnPatch, RulesDeps } from './ports'

export class RuleError extends Error {
  constructor(
    readonly code: 'RULE_INVALID' | 'RULE_NOT_FOUND' | 'RULE_LIMIT',
    message: string,
  ) {
    super(message)
    this.name = 'RuleError'
  }
}

/** Lançamento ainda não gravado (importação, captura). */
export interface ClassifyItem {
  description: string
  amountCents: number
  accountId: string
  /** `kind` do ledger. */
  kind: string
  categoryId?: string | null
}

export interface ClassifyResult extends RuleOutcome {
  /** Só quando `resolveMerchants` e uma regra define o estabelecimento. */
  merchantId: string | null
}

export interface PreviewSample {
  id: string
  date: Date
  description: string
  currentCategoryId: string | null
  newCategoryId: string | null
  rules: string[]
}

export interface RulesRunResult {
  /** Lançamentos que casam alguma regra. */
  matched: number
  /** Os que mudam (ou mudariam). */
  wouldChange: number
  /** Têm campo travado pelo dono que uma regra queria mudar. */
  locked: number
  /** Lançamentos que falharam ao gravar. */
  failed: number
  sample: PreviewSample[]
}

const SAMPLE_LIMIT = 20
const SKIPPED_KINDS: ReadonlySet<string> = new Set(['TRANSFER', 'CARD_PAYMENT'])

export const merchantKeyOf = (description: string) =>
  normalizeMerchantKey(cleanBankDescription(description).cleaned)

function toRuleInput(item: ClassifyItem): RuleInput {
  return {
    rawDescription: item.description,
    merchantKey: merchantKeyOf(item.description),
    amountCents: item.amountCents,
    accountId: item.accountId,
    kind: item.kind,
    direction:
      item.kind === 'INCOME' || (item.kind === 'ADJUSTMENT' && item.amountCents > 0) ? 'in' : 'out',
  }
}

/** Regra com JSON inválido no banco é ignorada (RN-05). */
function toEngineRule(record: RuleRecord): EngineRule | null {
  const conditions = conditionSchema.safeParse(record.conditions)
  const actions = z.array(actionSchema).safeParse(record.actions)
  if (!conditions.success || !actions.success) {
    console.warn(`[rules] regra ${record.id} ignorada: conteúdo inválido.`)
    return null
  }
  return { ...record, conditions: conditions.data, actions: actions.data }
}

/**
 * Tira a categoria que não serve para o lançamento (inexistente, arquivada ou do outro tipo),
 * junto com a regra que a definiria.
 */
function usableRules(
  rules: readonly EngineRule[],
  categories: readonly RuleCategoryRef[],
  kind: string,
): EngineRule[] {
  const wanted = kind === 'INCOME' ? 'INCOME' : 'EXPENSE'
  const ok = new Set(categories.filter((c) => !c.isArchived && c.type === wanted).map((c) => c.id))
  return rules.map((rule) => ({
    ...rule,
    actions: rule.actions.filter((a) => a.type !== 'setCategory' || ok.has(a.categoryId)),
  }))
}

export function createRulesService(deps: RulesDeps) {
  async function load(userId: string): Promise<EngineRule[]> {
    const records = await deps.rules.list(userId)
    return records.map(toEngineRule).filter((rule): rule is EngineRule => rule !== null)
  }

  async function validate(userId: string, raw: unknown): Promise<RuleDraft> {
    const parsed = ruleDraftSchema.safeParse(raw)
    if (!parsed.success) {
      throw new RuleError('RULE_INVALID', parsed.error.issues.map((i) => i.message).join(' '))
    }
    const categories = await deps.categories.listByUser(userId)
    for (const action of parsed.data.actions) {
      if (action.type !== 'setCategory') continue
      if (!categories.some((c) => c.id === action.categoryId && !c.isArchived)) {
        throw new RuleError('RULE_INVALID', 'A categoria da regra não existe ou está arquivada.')
      }
    }
    return parsed.data
  }

  async function assertRoom(userId: string, ignoreId?: string) {
    const active = (await deps.rules.list(userId)).filter((r) => r.isActive && r.id !== ignoreId)
    if (active.length >= MAX_ACTIVE_RULES) {
      throw new RuleError('RULE_LIMIT', `Limite de ${MAX_ACTIVE_RULES} regras ativas atingido.`)
    }
  }

  async function findRecord(userId: string, id: string) {
    const record = (await deps.rules.list(userId)).find((r) => r.id === id)
    if (!record) throw new RuleError('RULE_NOT_FOUND', 'Regra não encontrada.')
    return record
  }

  /** Aplica as regras ativas a itens novos. Categoria informada nunca é trocada. */
  async function classify(
    userId: string,
    items: readonly ClassifyItem[],
    opts: { resolveMerchants?: boolean } = {},
  ): Promise<ClassifyResult[]> {
    const rules = await load(userId)
    const categories = rules.length > 0 ? await deps.categories.listByUser(userId) : []
    const results: ClassifyResult[] = []
    for (const item of items) {
      const outcome = runRules(
        usableRules(rules, categories, item.kind),
        { ...toRuleInput(item), userLocked: item.categoryId ? { categoryId: true } : {} },
        merchantKeyOf,
      )
      const name = outcome.patch.merchantName
      const merchant =
        name && opts.resolveMerchants ? await deps.merchants.resolve(userId, name) : null
      results.push({ ...outcome, merchantId: merchant?.id ?? null })
    }
    return results
  }

  /**
   * Roda regras sobre os lançamentos. `onlyUncategorized` restringe aos sem categoria; sem ele,
   * serve à prévia de uma regra sobre todo o histórico.
   */
  async function sweep(
    userId: string,
    rules: readonly EngineRule[],
    opts: { onlyUncategorized: boolean; onlyNeedsReview?: boolean; write: boolean },
  ): Promise<RulesRunResult> {
    const categories = await deps.categories.listByUser(userId)
    const transactions = (await deps.transactions.list(userId)).filter(
      (txn) =>
        !SKIPPED_KINDS.has(txn.kind) &&
        (!opts.onlyUncategorized || txn.categoryId === null) &&
        (!opts.onlyNeedsReview || txn.review === 'NEEDS_REVIEW'),
    )
    const result: RulesRunResult = { matched: 0, wouldChange: 0, locked: 0, failed: 0, sample: [] }
    const hits = new Map<string, number>()

    for (const txn of transactions) {
      const description = txn.rawDescription ?? txn.description
      const outcome = runRules(
        usableRules(rules, categories, txn.kind),
        {
          ...toRuleInput({ ...txn, description, amountCents: txn.amount }),
          userLocked: txn.userLocked,
        },
        merchantKeyOf,
      )
      if (outcome.applied.length === 0 && outcome.skippedLocked.length === 0) continue
      result.matched += 1
      if (outcome.skippedLocked.length > 0) result.locked += 1
      const patch = changesFor(txn, outcome)
      const name = outcome.patch.merchantName
      if (Object.keys(patch).length === 0 && !(name && !txn.merchantId)) continue

      if (opts.write) {
        try {
          const merchant = name ? await deps.merchants.resolve(userId, name) : null
          if (merchant && merchant.id !== txn.merchantId) patch.merchantId = merchant.id
          if (Object.keys(patch).length === 0) continue
          await deps.transactions.apply(userId, txn.id, patch)
        } catch (error) {
          console.error(
            '[rules] aplicação falhou:',
            error instanceof Error ? error.name : 'unknown',
          )
          result.failed += 1
          continue
        }
        for (const applied of outcome.applied) {
          hits.set(applied.ruleId, (hits.get(applied.ruleId) ?? 0) + 1)
        }
      }
      result.wouldChange += 1
      if (result.sample.length < SAMPLE_LIMIT) {
        result.sample.push({
          id: txn.id,
          date: txn.date,
          description: txn.description,
          currentCategoryId: txn.categoryId,
          newCategoryId: patch.categoryId ?? txn.categoryId,
          rules: outcome.applied.map((a) => a.name),
        })
      }
    }
    if (hits.size > 0) await deps.rules.recordHits(userId, hits, deps.clock())
    return result
  }

  return {
    classify,

    listRules: (userId: string) => deps.rules.list(userId),

    async createRule(userId: string, raw: unknown): Promise<RuleRecord> {
      const draft = await validate(userId, raw)
      if (draft.isActive) await assertRoom(userId)
      return deps.rules.create(userId, { ...draft, origin: 'USER' })
    },

    async updateRule(
      userId: string,
      id: string,
      patch: Partial<Record<keyof RuleDraft, unknown>>,
    ): Promise<RuleRecord> {
      const current = await findRecord(userId, id)
      const draft = await validate(userId, {
        name: current.name,
        stage: current.stage,
        priority: current.priority,
        conditions: current.conditions,
        actions: current.actions,
        isActive: current.isActive,
        ...patch,
      })
      if (draft.isActive) await assertRoom(userId, id)
      const updated = await deps.rules.update(userId, id, draft)
      if (!updated) throw new RuleError('RULE_NOT_FOUND', 'Regra não encontrada.')
      return updated
    },

    async deleteRule(userId: string, id: string): Promise<void> {
      if (!(await deps.rules.delete(userId, id))) {
        throw new RuleError('RULE_NOT_FOUND', 'Regra não encontrada.')
      }
    },

    /** "Esta regra afeta N lançamentos": uma regra isolada sobre o histórico, sem gravar. */
    async previewRule(userId: string, rule: { id: string } | { draft: unknown }) {
      let engine: EngineRule
      if ('id' in rule) {
        const parsed = toEngineRule(await findRecord(userId, rule.id))
        if (!parsed) throw new RuleError('RULE_INVALID', 'A regra gravada está inválida.')
        engine = { ...parsed, isActive: true }
      } else {
        const draft = await validate(userId, rule.draft)
        engine = {
          ...draft,
          id: 'preview',
          origin: 'USER',
          isActive: true,
          createdAt: deps.clock(),
        }
      }
      return sweep(userId, [engine], { onlyUncategorized: false, write: false })
    },

    /** Aplica as regras ativas (ou uma) aos lançamentos sem categoria. */
    async applyRules(
      userId: string,
      opts: { dryRun?: boolean; ruleId?: string; onlyNeedsReview?: boolean } = {},
    ): Promise<RulesRunResult> {
      let rules = await load(userId)
      if (opts.ruleId) {
        await findRecord(userId, opts.ruleId)
        rules = rules.filter((rule) => rule.id === opts.ruleId)
      }
      return sweep(userId, rules, {
        onlyUncategorized: true,
        onlyNeedsReview: opts.onlyNeedsReview,
        write: !opts.dryRun,
      })
    },
  }
}

/** Só o que difere do lançamento atual (reaplicar não muda nada). */
function changesFor(txn: LedgerTxn, outcome: RuleOutcome): RuleTxnPatch {
  const patch: RuleTxnPatch = {}
  const { categoryId, tags, excludeFromBudget } = outcome.patch
  if (categoryId && categoryId !== txn.categoryId) patch.categoryId = categoryId
  const missing = tags?.filter((tag) => !txn.tags.includes(tag.toLocaleLowerCase('pt-BR'))) ?? []
  if (missing.length > 0) patch.tags = [...txn.tags, ...missing]
  if (excludeFromBudget !== undefined && excludeFromBudget !== txn.excludeFromBudget) {
    patch.excludeFromBudget = excludeFromBudget
  }
  return patch
}

export type RulesService = ReturnType<typeof createRulesService>
