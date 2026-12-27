/**
 * Tools de estorno e reembolso (FC2-EX-22): sugerir, aplicar, ligar e desligar. A regra mora em
 * `ledger`; aqui só se valida e formata.
 */
import { z } from 'zod'

import {
  isLedgerError,
  type ApplyRefundsInput,
  type ApplyRefundsResult,
  type LinkRefundResult,
  type RefundLine,
  type RefundSuggestions,
  type SuggestRefundsInput,
} from '@/server/modules/ledger'

import { ToolError, dateString, defineTool, norm, reais, toDay, toNoonUtc } from '../kit'
import type { DomainTool } from '../kit'

export interface EstornosDeps {
  listAccounts(userId: string): Promise<Array<{ id: string; name: string }>>
  suggest(userId: string, input: SuggestRefundsInput): Promise<RefundSuggestions>
  apply(userId: string, input: ApplyRefundsInput): Promise<ApplyRefundsResult>
  link(userId: string, refundId: string, expenseId: string): Promise<LinkRefundResult>
  unlink(userId: string, refundId: string): Promise<{ expenseId: string | null }>
}

const id = z.string().min(1).max(64)
const scope = {
  from: dateString.optional().describe('Só estornos a partir deste dia.'),
  to: dateString.optional().describe('Só lançamentos até este dia.'),
  account: z.string().min(1).optional().describe('Nome da conta.'),
}
const suggestSchema = z.object(scope)
const applySchema = z.object({
  ...scope,
  dryRun: z.boolean().optional().describe('Padrão true: só simula. false grava.'),
  pares: z
    .array(z.object({ estornoId: id, gastoId: id }))
    .min(1)
    .max(200)
    .optional()
    .describe('Só estes pares. Sem isto, todos os pares certos.'),
})
const linkSchema = z.object({ estornoId: id, gastoId: id })
const unlinkSchema = z.object({ estornoId: id })

const line = (item: RefundLine) => ({
  id: item.id,
  data: toDay(item.date),
  descricao: item.description,
  valor: reais(item.amount),
  conta: item.accountName,
})

const pairOut = (pair: { refund: RefundLine; expense: RefundLine }) => ({
  estorno: line(pair.refund),
  gasto: line(pair.expense),
})

async function scopeOf(
  deps: EstornosDeps,
  userId: string,
  args: { from?: string; to?: string; account?: string },
): Promise<SuggestRefundsInput> {
  if (args.from && args.to && args.from > args.to) {
    throw new ToolError('A data inicial (from) não pode ser depois da final (to).')
  }
  let accountId: string | undefined
  if (args.account) {
    const wanted = norm(args.account)
    accountId = (await deps.listAccounts(userId)).find((item) => norm(item.name) === wanted)?.id
    if (!accountId) throw new ToolError(`Conta não encontrada: ${args.account}.`)
  }
  return {
    ...(args.from ? { from: toNoonUtc(args.from) } : {}),
    ...(args.to ? { to: toNoonUtc(args.to) } : {}),
    ...(accountId ? { accountId } : {}),
  }
}

async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (isLedgerError(error)) throw new ToolError(error.message)
    throw error
  }
}

export const ESTORNOS_TOOLS: DomainTool<EstornosDeps>[] = [
  defineTool<EstornosDeps, typeof suggestSchema>({
    name: 'sugerir_vinculos_de_estorno',
    title: 'Sugerir vínculos de estorno',
    description:
      'Simula a ligação dos estornos sem vínculo aos gastos (mesma conta, mesmo valor, estorno no mesmo dia ou até 10 dias depois, descrição parecida). Não grava. pares são os certos; duvidosos trazem os candidatos para o dono escolher; semPar não tem gasto correspondente. Mostre a lista ao dono antes de gravar com aplicar_vinculos_de_estorno. Reembolso de outra pessoa não entra: o dono escolhe o gasto e você usa vincular_estorno.',
    write: false,
    schema: suggestSchema,
    async run(deps, ctx, args) {
      const found = await deps.suggest(ctx.userId, await scopeOf(deps, ctx.userId, args))
      return {
        pares: found.pairs.map(pairOut),
        duvidosos: found.doubtful.map((item) => ({
          estorno: line(item.refund),
          motivo: item.reason,
          candidatos: item.candidates.map(line),
        })),
        semPar: found.unpaired.map(line),
      }
    },
  }),
  defineTool<EstornosDeps, typeof applySchema>({
    name: 'aplicar_vinculos_de_estorno',
    title: 'Aplicar vínculos de estorno',
    description:
      'Grava os vínculos sugeridos. Fluxo obrigatório: sugerir_vinculos_de_estorno (ou esta com dryRun true, que é o padrão), mostrar a lista ao dono e só então repetir com dryRun false. Sem pares, liga só os certos; os duvidosos só entram se o dono escolher e você informar em pares. Reembolso de outra pessoa nunca é ligado aqui. Só o vínculo é gravado: valor, data, conta, tipo e saldo não mudam. Pode repetir sem duplicar.',
    write: true,
    schema: applySchema,
    async run(deps, ctx, args) {
      const input = await scopeOf(deps, ctx.userId, args)
      const result = await guard(() =>
        deps.apply(ctx.userId, {
          ...input,
          dryRun: args.dryRun ?? true,
          ...(args.pares
            ? {
                pairs: args.pares.map((pair) => ({
                  refundId: pair.estornoId,
                  expenseId: pair.gastoId,
                })),
              }
            : {}),
        }),
      )
      return {
        dryRun: result.dryRun,
        [result.dryRun ? 'seriamLigados' : 'ligados']: result.linked.map(pairOut),
        recusados: result.refused.map((item) => ({
          estornoId: item.refundId,
          gastoId: item.expenseId,
          motivo: item.message,
        })),
      }
    },
  }),
  defineTool<EstornosDeps, typeof linkSchema>({
    name: 'vincular_estorno',
    title: 'Vincular estorno ou reembolso a um gasto',
    description:
      'Liga um estorno ou reembolso (estornoId) ao gasto que ele devolve (gastoId), com ids de listar_lancamentos. Só com o dono confirmando qual é o gasto. Estorno precisa ser da mesma conta; reembolso pode vir por outra conta e vários podem ir para o mesmo gasto, sem passar do valor dele. Grava só o vínculo, mesmo em lançamento conferido.',
    write: true,
    schema: linkSchema,
    async run(deps, ctx, args) {
      const result = await guard(() => deps.link(ctx.userId, args.estornoId, args.gastoId))
      return {
        ok: true,
        estornoId: result.refundId,
        gastoId: result.expenseId,
        jaExistia: result.alreadyLinked,
        aindaCabeNoGasto: reais(result.remainingCents),
      }
    },
  }),
  defineTool<EstornosDeps, typeof unlinkSchema>({
    name: 'desvincular_estorno',
    title: 'Desvincular estorno ou reembolso',
    description:
      'Desfaz a ligação de um estorno ou reembolso com o gasto. O lançamento continua como estorno; valor, data e saldo não mudam.',
    write: true,
    schema: unlinkSchema,
    async run(deps, ctx, args) {
      const result = await guard(() => deps.unlink(ctx.userId, args.estornoId))
      return { ok: true, estornoId: args.estornoId, gastoIdAnterior: result.expenseId }
    },
  }),
]
