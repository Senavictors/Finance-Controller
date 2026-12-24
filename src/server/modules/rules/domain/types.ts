/** Contrato do motor de regras (FC2-F4-03, ADR-024). Valores em centavos inteiros (ADR-002). */
import { z } from 'zod'

import { regexProblem } from './regex-safety'

export const RULE_STAGES = ['PRE', 'DEFAULT', 'POST'] as const
export type RuleStage = (typeof RULE_STAGES)[number]
export type RuleOrigin = 'USER' | 'LEARNED'

export const MAX_ACTIVE_RULES = 200

export const TEXT_FIELDS = [
  'merchantKey',
  'rawDescription',
  'accountId',
  'kind',
  'direction',
] as const
export const TEXT_OPS = ['equals', 'contains', 'startsWith', 'endsWith', 'regex', 'in'] as const

export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | {
      field: (typeof TEXT_FIELDS)[number]
      op: (typeof TEXT_OPS)[number]
      value: string | string[]
    }
  | {
      field: 'amountCents'
      op: 'equals' | 'gte' | 'lte' | 'between'
      value: number | [number, number]
    }

const cents = z.number().int().min(0).max(2_000_000_000)
const text = z.string().trim().min(1).max(200)

const textCondition = z
  .object({
    field: z.enum(TEXT_FIELDS),
    op: z.enum(TEXT_OPS),
    value: z.union([text, z.array(text).min(1).max(50)]),
  })
  .superRefine((condition, ctx) => {
    if (Array.isArray(condition.value) !== (condition.op === 'in')) {
      ctx.addIssue({ code: 'custom', message: 'Só o operador "in" recebe lista.' })
      return
    }
    if (condition.op === 'regex') {
      const problem = regexProblem(condition.value as string)
      if (problem) ctx.addIssue({ code: 'custom', message: problem })
    }
  })

const amountCondition = z
  .object({
    field: z.literal('amountCents'),
    op: z.enum(['equals', 'gte', 'lte', 'between']),
    value: z.union([cents, z.tuple([cents, cents])]),
  })
  .superRefine((condition, ctx) => {
    const range = Array.isArray(condition.value)
    if (range !== (condition.op === 'between')) {
      ctx.addIssue({ code: 'custom', message: 'Só "between" recebe o par [mínimo, máximo].' })
    } else if (Array.isArray(condition.value) && condition.value[0] > condition.value[1]) {
      ctx.addIssue({ code: 'custom', message: 'Faixa de valor invertida.' })
    }
  })

export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.strictObject({ all: z.array(conditionSchema).min(1).max(20) }),
    z.strictObject({ any: z.array(conditionSchema).min(1).max(20) }),
    z.strictObject({ not: conditionSchema }),
    textCondition,
    amountCondition,
  ]),
)

export const actionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('setCategory'), categoryId: text }),
  z.strictObject({ type: z.literal('setMerchant'), name: text }),
  z.strictObject({ type: z.literal('addTags'), tags: z.array(text).min(1).max(10) }),
  z.strictObject({ type: z.literal('excludeFromBudget'), value: z.boolean() }),
  z.strictObject({ type: z.literal('markReviewed') }),
])
export type RuleAction = z.infer<typeof actionSchema>

export const ruleDraftSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    stage: z.enum(RULE_STAGES).default('DEFAULT'),
    priority: z.number().int().min(0).max(10_000).default(100),
    conditions: conditionSchema,
    actions: z.array(actionSchema).min(1).max(10),
    isActive: z.boolean().default(true),
  })
  .strict()
export type RuleDraft = z.infer<typeof ruleDraftSchema>

/** Regra pronta para o motor. */
export interface EngineRule {
  id: string
  name: string
  stage: RuleStage
  priority: number
  origin: RuleOrigin
  isActive: boolean
  createdAt: Date
  conditions: Condition
  actions: RuleAction[]
}

export interface RuleInput {
  rawDescription: string
  merchantKey: string
  /** Sinal ignorado nas condições: o sentido está em `direction`. */
  amountCents: number
  accountId: string
  kind: string
  direction: 'in' | 'out'
  /** Campos travados pelo dono (ADR-024): nenhuma ação os altera. */
  userLocked?: Readonly<Record<string, boolean>>
}

export interface RulePatch {
  categoryId?: string
  merchantName?: string
  tags?: string[]
  excludeFromBudget?: boolean
  markReviewed?: boolean
}

export interface AppliedRule {
  ruleId: string
  name: string
  stage: RuleStage
  origin: RuleOrigin
  /** Campos que a regra definiu. */
  fields: string[]
}

export interface RuleOutcome {
  patch: RulePatch
  /** Regras que casaram e definiram algo, na ordem. */
  applied: AppliedRule[]
  /** Quem definiu a categoria. */
  categoryRuleId: string | null
  categorySource: 'RULE' | null
  /** Campos que alguma regra quis mudar e estavam travados. */
  skippedLocked: string[]
}
