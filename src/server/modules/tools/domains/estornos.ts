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
  type OpenReimbursement,
  type RefundLine,
  type RefundPart,
  type RefundSuggestions,
  type SetRefundPartsResult,
  type SuggestRefundsInput,
  type UnlinkRefundResult,
} from '@/server/modules/ledger'

import { ToolError, dateString, defineTool, norm, reais, toDay, toNoonUtc } from '../kit'
import type { DomainTool } from '../kit'

export interface EstornosDeps {
  listAccounts(userId: string): Promise<Array<{ id: string; name: string }>>
  suggest(userId: string, input: SuggestRefundsInput): Promise<RefundSuggestions>
  apply(userId: string, input: ApplyRefundsInput): Promise<ApplyRefundsResult>
  link(
    userId: string,
    refundId: string,
    expenseId: string,
    amountCents?: number,
  ): Promise<LinkRefundResult>
  setParts(
    userId: string,
    refundId: string,
    parts: readonly RefundPart[],
  ): Promise<SetRefundPartsResult>
  unlink(userId: string, refundId: string, expenseId?: string): Promise<UnlinkRefundResult>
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
    .describe('Só estes pares, aprovados pelo dono. Sem isto, os pares certos de estorno comum.'),
})
const cents = z.number().int().positive()
const linkSchema = z.object({
  estornoId: id,
  gastoId: id.optional().describe('Um gasto. No reembolso, cria ou altera só a parte dele.'),
  valorCents: cents
    .optional()
    .describe('Parte deste gasto, em centavos. Sem isto, o máximo que cabe.'),
  partes: z
    .array(z.object({ gastoId: id, valorCents: cents }))
    .min(1)
    .max(50)
    .optional()
    .describe('Só reembolso: o conjunto final de partes (substitui as atuais).'),
})
const unlinkSchema = z.object({
  estornoId: id,
  gastoId: id.optional().describe('Remove só a parte deste gasto. Sem isto, tudo.'),
})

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

const openOut = (item: OpenReimbursement) => ({
  reembolso: line(item.refund),
  origem: item.origin,
  valorLigado: reais(item.linkedCents),
  faltaLigar: reais(item.missingCents),
})

const companyOut = (pair: RefundSuggestions['companyPairs'][number]) => ({
  reembolso: line(pair.refund),
  gasto: line(pair.expense),
  motivo: pair.reason,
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
      'Simula a ligação dos estornos sem vínculo aos gastos (mesma conta, mesmo valor, estorno no mesmo dia ou até 10 dias depois, descrição parecida). Não grava. pares são os certos; duvidosos trazem os candidatos para o dono escolher; semPar não tem gasto correspondente. Mostre a lista ao dono antes de gravar com aplicar_vinculos_de_estorno. reembolsosDeEmpresa são sugestões de Pix "Reembolso recebido" ou, sem esse texto e sem ser de pessoa, de um único gasto da mesma conta, valor, dia e contraparte (motivo mesma-contraparte-mesmo-dia): só gravam se o dono aprovar e você as informar em pares. Os demais (ver origem em reembolsosALigar) não têm sugestão: o dono escolhe o gasto e você usa vincular_estorno. Nada é vinculado sem aprovação do dono.',
    write: false,
    schema: suggestSchema,
    async run(deps, ctx, args) {
      const found = await deps.suggest(ctx.userId, await scopeOf(deps, ctx.userId, args))
      return {
        pares: found.pairs.map(pairOut),
        reembolsosDeEmpresa: found.companyPairs.map(companyOut),
        duvidosos: found.doubtful.map((item) => ({
          estorno: line(item.refund),
          motivo: item.reason,
          candidatos: item.candidates.map(line),
        })),
        semPar: found.unpaired.map(line),
        reembolsosALigar: found.openReimbursements.map(openOut),
      }
    },
  }),
  defineTool<EstornosDeps, typeof applySchema>({
    name: 'aplicar_vinculos_de_estorno',
    title: 'Aplicar vínculos de estorno',
    description:
      'Grava os vínculos sugeridos. Fluxo obrigatório: sugerir_vinculos_de_estorno (ou esta com dryRun true, que é o padrão), mostrar a lista ao dono e só então repetir com dryRun false. Sem pares, liga só os certos; os duvidosos só entram se o dono escolher e você informar em pares. reembolsosDeEmpresa nunca entram sozinhos: só em pares aprovados pelo dono, e gravam como parte. Reembolso de pessoa, ou sem origem clara fora dessas sugestões, não é ligado aqui. Só o vínculo é gravado: valor, data, conta, tipo e saldo não mudam. Pode repetir sem duplicar.',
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
        ...(result.openReimbursements
          ? { reembolsosALigar: result.openReimbursements.map(openOut) }
          : {}),
        ...(result.companyPairs
          ? { reembolsosDeEmpresa: result.companyPairs.map(companyOut) }
          : {}),
      }
    },
  }),
  defineTool<EstornosDeps, typeof linkSchema>({
    name: 'vincular_estorno',
    title: 'Vincular estorno ou reembolso a um gasto',
    description:
      'Liga um estorno ou reembolso (estornoId) ao gasto que ele devolve, com ids de listar_lancamentos. Só com o dono confirmando o gasto e o valor. Estorno: um gastoId, da mesma conta, pelo valor inteiro. Reembolso: divida com partes [{ gastoId, valorCents }] ou ligue um gastoId por vez; as contas podem ser diferentes; a soma não passa do reembolso nem de cada gasto. Mostre faltaLigar. Grava só o vínculo, mesmo em lançamento conferido.',
    write: true,
    schema: linkSchema,
    async run(deps, ctx, args) {
      const { gastoId, partes, valorCents } = args
      if ((gastoId === undefined) === (partes === undefined)) {
        throw new ToolError('Informe gastoId ou partes (só um dos dois).')
      }
      if (partes) {
        if (valorCents !== undefined) {
          throw new ToolError('Com partes, o valor vai em cada item de partes.')
        }
        const saved = await guard(() =>
          deps.setParts(
            ctx.userId,
            args.estornoId,
            partes.map((part) => ({ expenseId: part.gastoId, amountCents: part.valorCents })),
          ),
        )
        return {
          ok: true,
          estornoId: saved.refundId,
          jaExistia: saved.alreadyLinked,
          partes: saved.parts.map((part) => ({
            gastoId: part.expenseId,
            valor: reais(part.amountCents),
          })),
          valorLigado: reais(saved.linkedCents),
          faltaLigar: reais(saved.missingCents),
        }
      }
      const result = await guard(() => deps.link(ctx.userId, args.estornoId, gastoId!, valorCents))
      return {
        ok: true,
        estornoId: result.refundId,
        gastoId: result.expenseId,
        jaExistia: result.alreadyLinked,
        valorDaParte: reais(result.amountCents),
        faltaLigar: reais(result.missingCents),
        aindaCabeNoGasto: reais(result.remainingCents),
      }
    },
  }),
  defineTool<EstornosDeps, typeof unlinkSchema>({
    name: 'desvincular_estorno',
    title: 'Desvincular estorno ou reembolso',
    description:
      'Desfaz a ligação de um estorno ou reembolso com o gasto. No reembolso dividido, gastoId remove só a parte daquele gasto; sem ele, remove todas. O lançamento continua como estorno; valor, data e saldo não mudam.',
    write: true,
    schema: unlinkSchema,
    async run(deps, ctx, args) {
      const result = await guard(() => deps.unlink(ctx.userId, args.estornoId, args.gastoId))
      return {
        ok: true,
        estornoId: args.estornoId,
        gastoIdAnterior: result.expenseId,
        gastosDesligados: result.expenseIds,
      }
    },
  }),
]
