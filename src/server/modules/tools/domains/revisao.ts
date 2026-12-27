/**
 * Tools do Inbox de revisão (FC2-F4-05, ADR-025). Só traduz nomes e formatos: as regras moram no
 * módulo `review`.
 */
import { z } from 'zod'

import type { CategoryRecord } from '@/server/modules/categories'
import { LedgerError } from '@/server/modules/ledger'
import { RuleError } from '@/server/modules/rules'
import {
  BATCH_LIMIT,
  ReviewError,
  type ReviewItem,
  type ReviewService,
} from '@/server/modules/review'

import { ToolError, dateString, defineTool, norm, reais } from '../kit'
import type { DomainTool, ToolContext } from '../kit'

export interface RevisaoDeps {
  review: Pick<
    ReviewService,
    'listReviewQueue' | 'reviewSummary' | 'resolveReviewItem' | 'markReviewed' | 'snoozeReviewItem'
  >
  listCategories(userId: string): Promise<CategoryRecord[]>
}

function tool<S extends z.ZodType>(definition: {
  name: string
  title: string
  description: string
  write: boolean
  schema: S
  run(deps: RevisaoDeps, ctx: ToolContext, args: z.infer<S>): Promise<unknown>
}): DomainTool<RevisaoDeps> {
  return defineTool<RevisaoDeps, S>({
    ...definition,
    async run(deps, ctx, args) {
      try {
        return await definition.run(deps, ctx, args)
      } catch (error) {
        if (
          error instanceof ReviewError ||
          error instanceof RuleError ||
          error instanceof LedgerError
        ) {
          throw new ToolError(error.message)
        }
        throw error
      }
    },
  })
}

async function categoryId(deps: RevisaoDeps, userId: string, reference: string) {
  const all = (await deps.listCategories(userId)).filter((c) => !c.isArchived)
  const wanted = norm(reference)
  const byKey = all.find((c) => c.key === wanted)
  if (byKey) return byKey.id
  const byName = all.filter((c) => norm(c.name) === wanted)
  if (byName.length === 1) return byName[0]!.id
  throw new ToolError(
    byName.length === 0
      ? `Categoria não encontrada: ${reference}.`
      : `Há mais de uma categoria "${reference}": informe a chave.`,
  )
}

const summaryOf = (item: ReviewItem) => ({
  id: item.id,
  data: item.date,
  valor: reais(item.amount),
  descricao: item.description,
  descricaoOriginal: item.rawDescription,
  tipo: item.kind,
  ...(item.role ? { papel: item.role } : {}),
  conta: item.accountName,
  categoria: item.categoryName,
  motivos: item.reasons,
  sugestoes: item.suggestions.map((s) => ({ categoria: s.categoryName, porque: s.explanation })),
  ...(item.plannedMatches.length > 0
    ? {
        previstosPossiveis: item.plannedMatches.map((p) => ({
          id: p.id,
          descricao: p.description,
          data: p.date,
          valor: reais(p.amount),
        })),
      }
    : {}),
  ...(item.duplicateIds.length > 0 ? { possiveisDuplicados: item.duplicateIds } : {}),
})

const id = z.string().min(1).describe('id de listar_para_revisao.')

export const REVISAO_TOOLS: DomainTool<RevisaoDeps>[] = [
  tool({
    name: 'listar_para_revisao',
    title: 'Lançamentos para revisar',
    description:
      'Fila de revisão com motivo, sugestão de categoria explicada, tipo e a descrição original do banco. Pagine com limit e offset até proximoOffset vir null. Para match com previsto use casar_lancamento_com_previsto; para transferência, sugerir_transferencias_e_pagamentos.',
    write: false,
    schema: z.object({
      limit: z.number().int().min(1).max(100).optional().describe('Padrão 30.'),
      offset: z.number().int().min(0).optional().describe('Quantos itens pular. Padrão 0.'),
    }),
    async run(deps, ctx, args) {
      const { items, snoozed } = await deps.review.listReviewQueue(ctx.userId)
      const offset = args.offset ?? 0
      const end = offset + (args.limit ?? 30)
      return {
        total: items.length,
        adiados: snoozed,
        proximoOffset: end < items.length ? end : null,
        itens: items.slice(offset, end).map(summaryOf),
      }
    },
  }),
  tool({
    name: 'resumo_da_revisao',
    title: 'Resumo da revisão',
    description: 'Quantos lançamentos esperam revisão, por motivo, e quantos estão adiados.',
    write: false,
    schema: z.object({}),
    async run(deps, ctx) {
      const summary = await deps.review.reviewSummary(ctx.userId)
      return { total: summary.total, adiados: summary.snoozed, porMotivo: summary.byReason }
    },
  }),
  tool({
    name: 'revisar_lancamento',
    title: 'Revisar um lançamento',
    description:
      'Define a categoria (category) ou aceita a primeira sugestão (acceptSuggestion) e marca como revisado. alwaysForMerchant cria ou atualiza a regra do estabelecimento (ou da contraparte, em Pix, TED e boleto); descrição genérica demais, ou que pegaria várias outras descrições, não vira regra e volta em aviso.',
    write: true,
    schema: z.object({
      id,
      category: z.string().min(1).optional().describe('Chave ou nome da categoria.'),
      acceptSuggestion: z.boolean().optional(),
      alwaysForMerchant: z.boolean().optional(),
    }),
    async run(deps, ctx, args) {
      const result = await deps.review.resolveReviewItem(ctx.userId, {
        id: args.id,
        categoryId: args.category ? await categoryId(deps, ctx.userId, args.category) : undefined,
        acceptSuggestion: args.acceptSuggestion,
        alwaysForMerchant: args.alwaysForMerchant,
      })
      return {
        id: result.id,
        revisado: result.reviewed,
        regra: result.rule,
        ...(result.ruleCondition ? { condicaoDaRegra: result.ruleCondition } : {}),
        ...(result.warning ? { aviso: result.warning } : {}),
      }
    },
  }),
  tool({
    name: 'revisar_em_lote',
    title: 'Revisar em lote',
    description:
      'Marca vários como revisados. Com acceptSuggestions, os sem categoria recebem a sugestão. Itens com possível match, transferência ou duplicado ficam de fora.',
    write: true,
    schema: z.object({
      ids: z.array(id).min(1).max(BATCH_LIMIT),
      acceptSuggestions: z.boolean().optional(),
    }),
    async run(deps, ctx, args) {
      const result = await deps.review.markReviewed(ctx.userId, args)
      return {
        revisados: result.reviewed,
        categorizados: result.categorized,
        ignorados: result.skipped.map((s) => ({ id: s.id, motivo: s.reason })),
      }
    },
  }),
  tool({
    name: 'adiar_revisao',
    title: 'Adiar revisão',
    description: 'Tira o lançamento da fila até a data (padrão: amanhã).',
    write: true,
    schema: z.object({ id, until: dateString.optional() }),
    async run(deps, ctx, args) {
      const result = await deps.review.snoozeReviewItem(ctx.userId, args)
      return { id: result.id, ate: result.until }
    },
  }),
]
