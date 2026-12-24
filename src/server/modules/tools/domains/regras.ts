/**
 * Tools de regras de categorização (FC2-F4-03, ADR-025). Só traduz nomes e formatos: as regras
 * moram no módulo `rules`. As condições chegam em lista plana (mais fácil para o agente) e viram
 * a árvore do motor.
 */
import { z } from 'zod'

import type { RunOnce } from '@/server/modules/idempotency'
import type { CategoryRecord } from '@/server/modules/categories'
import {
  RuleError,
  actionSchema,
  conditionSchema,
  type Condition,
  type RuleAction,
  type RuleRecord,
  type RulesRunResult,
  type RulesService,
} from '@/server/modules/rules'

import { RETRY_HINT, ToolError, defineTool, norm, toDay, once, operationKey } from '../kit'
import type { DomainTool, ToolContext } from '../kit'

export interface RegrasDeps {
  runOnce: RunOnce
  rules: Pick<
    RulesService,
    'listRules' | 'createRule' | 'updateRule' | 'deleteRule' | 'previewRule' | 'applyRules'
  >
  listCategories(userId: string): Promise<CategoryRecord[]>
  listAccounts(userId: string): Promise<Array<{ id: string; name: string }>>
}

function tool<S extends z.ZodType>(definition: {
  name: string
  title: string
  description: string
  write: boolean
  destructive?: boolean
  schema: S
  run(deps: RegrasDeps, ctx: ToolContext, args: z.infer<S>): Promise<unknown>
}): DomainTool<RegrasDeps> {
  return defineTool<RegrasDeps, S>({
    ...definition,
    async run(deps, ctx, args) {
      try {
        return await definition.run(deps, ctx, args)
      } catch (error) {
        if (error instanceof RuleError) throw new ToolError(error.message)
        throw error
      }
    },
  })
}

const cents = z.number().int().min(0).max(2_000_000_000)

const condition = z.object({
  field: z
    .enum(['description', 'merchant', 'account', 'amount', 'direction'])
    .describe(
      'description: texto do banco. merchant: nome limpo do estabelecimento. account: nome da conta. amount: valor em centavos, sem sinal. direction: in ou out.',
    ),
  op: z
    .enum(['contains', 'startsWith', 'endsWith', 'equals', 'regex', 'gte', 'lte', 'between'])
    .describe(
      'Texto: contains, startsWith, endsWith, equals, regex. Valor: equals, gte, lte, between.',
    ),
  value: z.string().max(200).optional().describe('Para campos de texto, conta e direction.'),
  amountCents: cents.optional().describe('Valor (ou mínimo, em between).'),
  maxAmountCents: cents.optional().describe('Máximo, só em between.'),
  negate: z.boolean().optional().describe('true inverte a condição.'),
})

const ruleShape = {
  match: z
    .enum(['all', 'any'])
    .optional()
    .describe('all (padrão): todas as condições. any: qualquer uma.'),
  conditions: z.array(condition).min(1).max(20),
  category: z.string().optional().describe('Chave ou nome da categoria a aplicar.'),
  merchantName: z.string().min(1).max(60).optional().describe('Nome de estabelecimento a aplicar.'),
  tags: z.array(z.string().min(1).max(30)).min(1).max(10).optional(),
  excludeFromBudget: z.boolean().optional().describe('true: ignorar no orçamento.'),
  markReviewed: z.boolean().optional().describe('true: não pedir revisão.'),
  stage: z
    .enum(['PRE', 'DEFAULT', 'POST'])
    .optional()
    .describe('PRE ajusta antes, DEFAULT categoriza (padrão), POST roda no fim.'),
  priority: z.number().int().min(0).max(10_000).optional().describe('Menor roda primeiro.'),
}
type RuleArgs = z.infer<z.ZodObject<typeof ruleShape>>
type ConditionArgs = z.infer<typeof condition>

const ACTION_KEYS = [
  'category',
  'merchantName',
  'tags',
  'excludeFromBudget',
  'markReviewed',
] as const

const collapse = (value: string) => norm(value).replace(/\s+/g, ' ')

async function categoryId(deps: RegrasDeps, userId: string, reference: string): Promise<string> {
  const all = (await deps.listCategories(userId)).filter((c) => !c.isArchived)
  const wanted = collapse(reference)
  const byKey = all.find((c) => c.key === wanted)
  if (byKey) return byKey.id
  const byName = all.filter((c) => collapse(c.name) === wanted)
  if (byName.length === 1) return byName[0]!.id
  if (byName.length === 0) throw new ToolError(`Categoria não encontrada: ${reference}.`)
  throw new ToolError(
    `Há mais de uma categoria "${reference}": informe a chave (${byName.map((c) => c.key).join(', ')}).`,
  )
}

async function toCondition(
  deps: RegrasDeps,
  userId: string,
  args: ConditionArgs,
): Promise<Condition> {
  let result: unknown
  if (args.field === 'amount') {
    const value = args.op === 'between' ? [args.amountCents, args.maxAmountCents] : args.amountCents
    result = { field: 'amountCents', op: args.op, value }
  } else {
    if (!args.value) throw new ToolError(`Informe value na condição de ${args.field}.`)
    if (args.field === 'account') {
      const accounts = await deps.listAccounts(userId)
      const found = accounts.find((a) => collapse(a.name) === collapse(args.value!))
      if (!found) throw new ToolError(`Conta não encontrada: ${args.value}.`)
      if (args.op !== 'equals') throw new ToolError('Condição de conta só aceita equals.')
      result = { field: 'accountId', op: 'equals', value: found.id }
    } else {
      const field = {
        description: 'rawDescription',
        merchant: 'merchantKey',
        direction: 'direction',
      }
      result = { field: field[args.field], op: args.op, value: args.value }
    }
  }
  const parsed = conditionSchema.safeParse(args.negate ? { not: result } : result)
  if (!parsed.success) {
    // A união do Zod esconde o motivo; reavalia sem a negação para devolvê-lo.
    const inner = conditionSchema.safeParse(result)
    const messages = (inner.error ?? parsed.error).issues.map((issue) => issue.message)
    throw new ToolError(`Condição inválida (${args.field} ${args.op}): ${messages.join(' ')}`)
  }
  return parsed.data
}

async function toConditions(deps: RegrasDeps, userId: string, args: RuleArgs): Promise<Condition> {
  const list = await Promise.all(args.conditions.map((c) => toCondition(deps, userId, c)))
  return args.match === 'any' ? { any: list } : { all: list }
}

async function toActions(deps: RegrasDeps, userId: string, args: Partial<RuleArgs>) {
  const actions: RuleAction[] = []
  if (args.category) {
    actions.push({ type: 'setCategory', categoryId: await categoryId(deps, userId, args.category) })
  }
  if (args.merchantName) actions.push({ type: 'setMerchant', name: args.merchantName })
  if (args.tags) actions.push({ type: 'addTags', tags: args.tags })
  if (args.excludeFromBudget !== undefined) {
    actions.push({ type: 'excludeFromBudget', value: args.excludeFromBudget })
  }
  if (args.markReviewed) actions.push({ type: 'markReviewed' })
  return z.array(actionSchema).parse(actions)
}

/** Acha a regra por id ou nome. */
async function findRule(deps: RegrasDeps, userId: string, reference: string): Promise<RuleRecord> {
  const rules = await deps.rules.listRules(userId)
  const byId = rules.find((r) => r.id === reference)
  if (byId) return byId
  const byName = rules.filter((r) => collapse(r.name) === collapse(reference))
  if (byName.length === 1) return byName[0]!
  if (byName.length === 0) throw new ToolError(`Regra não encontrada: ${reference}.`)
  throw new ToolError(`Há mais de uma regra "${reference}": informe o id.`)
}

async function views(deps: RegrasDeps, userId: string, rules: RuleRecord[]) {
  const [categories, accounts] = await Promise.all([
    deps.listCategories(userId),
    deps.listAccounts(userId),
  ])
  const names = new Map([...categories, ...accounts].map((item) => [item.id, item.name]))
  // Troca ids por nomes dentro da árvore gravada.
  const readable = (value: unknown): unknown =>
    JSON.parse(JSON.stringify(value), (_, item: unknown) =>
      typeof item === 'string' ? (names.get(item) ?? item) : item,
    )
  return rules.map((rule) => ({
    id: rule.id,
    nome: rule.name,
    estagio: rule.stage,
    prioridade: rule.priority,
    origem: rule.origin,
    ativa: rule.isActive,
    condicoes: readable(rule.conditions),
    acoes: readable(rule.actions),
    vezesAplicada: rule.hits,
    ultimaAplicacao: rule.lastHitAt ? toDay(rule.lastHitAt) : null,
  }))
}

async function runView(deps: RegrasDeps, userId: string, result: RulesRunResult) {
  const names = new Map((await deps.listCategories(userId)).map((c) => [c.id, c.name]))
  const name = (id: string | null) => (id ? (names.get(id) ?? null) : null)
  return {
    casaram: result.matched,
    mudam: result.wouldChange,
    travados: result.locked,
    falharam: result.failed,
    amostra: result.sample.map((item) => ({
      id: item.id,
      data: toDay(item.date),
      descricao: item.description,
      categoriaAtual: name(item.currentCategoryId),
      categoriaNova: name(item.newCategoryId),
      regras: item.rules,
    })),
  }
}

export const REGRAS_TOOLS: DomainTool<RegrasDeps>[] = [
  tool({
    name: 'listar_regras',
    title: 'Regras de categorização',
    description: 'Regras com condições, ações, prioridade, se estão ativas e quantas vezes agiram.',
    write: false,
    schema: z.object({}),
    async run(deps, ctx) {
      return { regras: await views(deps, ctx.userId, await deps.rules.listRules(ctx.userId)) }
    },
  }),
  tool({
    name: 'criar_regra',
    title: 'Criar regra',
    description:
      'Cria uma regra que categoriza lançamentos sem categoria (na importação e na captura). Informe ao menos uma ação. Rode testar_regra antes para ver o que casaria. Ela só muda o histórico com aplicar_regras. ' +
      RETRY_HINT,
    write: true,
    schema: z.object({
      name: z.string().min(1).max(80),
      ...ruleShape,
      clientRequestId: operationKey,
    }),
    async run(deps, ctx, args) {
      const input = {
        name: args.name,
        stage: args.stage,
        priority: args.priority,
        conditions: await toConditions(deps, ctx.userId, args),
        actions: await toActions(deps, ctx.userId, args),
      }
      const { value: created, tag } = await once(
        deps.runOnce,
        ctx.userId,
        'criar_regra',
        args.clientRequestId,
        () => deps.rules.createRule(ctx.userId, input),
      )
      return { ...tag, regra: (await views(deps, ctx.userId, [created]))[0] }
    },
  }),
  tool({
    name: 'atualizar_regra',
    title: 'Atualizar regra',
    description:
      'Muda nome, prioridade, estágio, condições (substituem todas), ações (se informar alguma, substituem todas) ou liga e desliga (active).',
    write: true,
    schema: z.object({
      rule: z.string().min(1).describe('Id ou nome da regra.'),
      name: z.string().min(1).max(80).optional(),
      active: z.boolean().optional(),
      ...ruleShape,
      conditions: ruleShape.conditions.optional(),
    }),
    async run(deps, ctx, args) {
      const current = await findRule(deps, ctx.userId, args.rule)
      const patch = {
        ...(args.name !== undefined ? { name: args.name } : {}),
        ...(args.active !== undefined ? { isActive: args.active } : {}),
        ...(args.stage !== undefined ? { stage: args.stage } : {}),
        ...(args.priority !== undefined ? { priority: args.priority } : {}),
        ...(args.conditions
          ? { conditions: await toConditions(deps, ctx.userId, args as RuleArgs) }
          : {}),
        ...(ACTION_KEYS.some((key) => args[key] !== undefined)
          ? { actions: await toActions(deps, ctx.userId, args) }
          : {}),
      }
      if (Object.keys(patch).length === 0) {
        throw new ToolError('Informe ao menos um campo para mudar.')
      }
      const updated = await deps.rules.updateRule(ctx.userId, current.id, patch)
      return { regra: (await views(deps, ctx.userId, [updated]))[0] }
    },
  }),
  tool({
    name: 'excluir_regra',
    title: 'Excluir regra',
    description:
      'Apaga a regra. O que ela já categorizou permanece. Para só desligar, use atualizar_regra com active false.',
    write: true,
    destructive: true,
    schema: z.object({ rule: z.string().min(1).describe('Id ou nome da regra.') }),
    async run(deps, ctx, args) {
      const current = await findRule(deps, ctx.userId, args.rule)
      await deps.rules.deleteRule(ctx.userId, current.id)
      return { ok: true, regra: current.name }
    },
  }),
  tool({
    name: 'testar_regra',
    title: 'Testar regra',
    description:
      'Mostra, sem gravar, o que uma regra casaria em todo o histórico. Informe rule (existente) ou conditions com ações (rascunho).',
    write: false,
    schema: z.object({
      rule: z.string().min(1).optional().describe('Id ou nome de regra existente.'),
      ...ruleShape,
      conditions: ruleShape.conditions.optional(),
    }),
    async run(deps, ctx, args) {
      let target: { id: string } | { draft: unknown }
      if (args.rule) target = { id: (await findRule(deps, ctx.userId, args.rule)).id }
      else if (args.conditions) {
        target = {
          draft: {
            name: 'rascunho',
            stage: args.stage,
            priority: args.priority,
            conditions: await toConditions(deps, ctx.userId, args as RuleArgs),
            actions: await toActions(deps, ctx.userId, args),
          },
        }
      } else throw new ToolError('Informe rule ou conditions.')
      return runView(deps, ctx.userId, await deps.rules.previewRule(ctx.userId, target))
    },
  }),
  tool({
    name: 'aplicar_regras',
    title: 'Aplicar regras aos lançamentos sem categoria',
    description:
      'Aplica as regras ativas (ou só uma) aos lançamentos já gravados que estão sem categoria, sem mexer no que o dono editou. Rode antes com dryRun true e confirme o total.',
    write: true,
    schema: z.object({
      rule: z.string().min(1).optional().describe('Id ou nome: aplica só esta regra.'),
      dryRun: z.boolean().optional().describe('true: só mostra o que mudaria.'),
    }),
    async run(deps, ctx, args) {
      const ruleId = args.rule ? (await findRule(deps, ctx.userId, args.rule)).id : undefined
      const result = await deps.rules.applyRules(ctx.userId, { dryRun: args.dryRun, ruleId })
      const view = await runView(deps, ctx.userId, result)
      return {
        previa: Boolean(args.dryRun),
        ...view,
        ...(result.sample.length > 0 ? {} : { aviso: 'Nenhum lançamento a mudar.' }),
      }
    },
  }),
]
