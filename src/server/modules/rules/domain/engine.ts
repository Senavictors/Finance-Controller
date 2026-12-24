/**
 * Motor de regras (FC2-F4-03, ADR-024). Puro. Estágios PRE, DEFAULT e POST; dentro de cada um,
 * regra do dono antes de aprendida, depois menor `priority`, depois a mais antiga. Em DEFAULT a
 * primeira que define categoria encerra o estágio e um campo já definido não é sobrescrito; em
 * PRE e POST todas as que casam são aplicadas.
 */
import { matches } from './conditions'
import {
  RULE_STAGES,
  type EngineRule,
  type RuleInput,
  type RuleOutcome,
  type RulePatch,
} from './types'

export function compareRules(a: EngineRule, b: EngineRule): number {
  return (
    Number(a.origin === 'LEARNED') - Number(b.origin === 'LEARNED') ||
    a.priority - b.priority ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    a.id.localeCompare(b.id)
  )
}

/** Campo do lançamento que cada campo do patch altera (chaves de `userLocked`). */
const LOCK_KEY: Partial<Record<keyof RulePatch, string>> = {
  categoryId: 'categoryId',
  merchantName: 'merchantId',
  tags: 'tags',
  excludeFromBudget: 'excludeFromBudget',
}

export function runRules(
  rules: readonly EngineRule[],
  input: RuleInput,
  /** Como derivar a chave a partir do nome que uma regra definir. */
  merchantKeyOf: (name: string) => string = (name) => name,
): RuleOutcome {
  const outcome: RuleOutcome = {
    patch: {},
    applied: [],
    categoryRuleId: null,
    categorySource: null,
    skippedLocked: [],
  }
  const skipped = new Set<string>()
  let current = input

  for (const stage of RULE_STAGES) {
    const ordered = rules.filter((rule) => rule.isActive && rule.stage === stage).sort(compareRules)
    for (const rule of ordered) {
      if (!matches(rule.conditions, current)) continue
      const fields: string[] = []
      const set = <K extends keyof RulePatch>(field: K, value: RulePatch[K]) => {
        const lock = LOCK_KEY[field]
        if (lock && input.userLocked?.[lock]) {
          skipped.add(lock)
          return false
        }
        if (stage === 'DEFAULT' && field !== 'tags' && outcome.patch[field] !== undefined) {
          return false
        }
        outcome.patch[field] = value
        fields.push(field)
        return true
      }

      for (const action of rule.actions) {
        if (action.type === 'setCategory') {
          if (set('categoryId', action.categoryId)) {
            outcome.categoryRuleId = rule.id
            outcome.categorySource = 'RULE'
          }
        } else if (action.type === 'setMerchant') {
          if (set('merchantName', action.name)) {
            current = { ...current, merchantKey: merchantKeyOf(action.name) }
          }
        } else if (action.type === 'addTags') {
          set('tags', [...new Set([...(outcome.patch.tags ?? []), ...action.tags])])
        } else if (action.type === 'excludeFromBudget') {
          set('excludeFromBudget', action.value)
        } else if (rule.origin === 'USER') {
          // RN-09: regra aprendida nunca confirma sozinha.
          set('markReviewed', true)
        }
      }

      if (fields.length > 0) {
        outcome.applied.push({
          ruleId: rule.id,
          name: rule.name,
          stage,
          origin: rule.origin,
          fields,
        })
      }
      if (stage === 'DEFAULT' && fields.includes('categoryId')) break
    }
  }
  outcome.skippedLocked = [...skipped]
  return outcome
}
