/**
 * Tools de conciliação (FC2-F4-04): transferências entre contas próprias, pagamentos de fatura e
 * casamento com previstos. Só traduz formatos: as regras moram nos use-cases.
 */
import { z } from 'zod'

import { CardsError } from '@/server/modules/cards'
import { LedgerError } from '@/server/modules/ledger'
import {
  MatchingError,
  type applyCardPaymentSuggestion,
  type applyTransferSuggestion,
  type listSuggestions,
} from '@/server/modules/matching'
import { RecurringError, type ApplyMatchResult } from '@/server/modules/recurring'

import { ToolError, dateString, defineTool, reais, toDay, toNoonUtc } from '../kit'
import type { DomainTool, ToolContext } from '../kit'

export interface ConciliacaoDeps {
  suggest(userId: string, period: { from: Date; to: Date }): ReturnType<typeof listSuggestions>
  applyTransfer(
    userId: string,
    input: { outgoingId: string; incomingId: string },
  ): ReturnType<typeof applyTransferSuggestion>
  applyCardPayment(
    userId: string,
    input: { transactionId: string; statementId: string },
  ): ReturnType<typeof applyCardPaymentSuggestion>
  applyMatch(
    userId: string,
    input: { incomingId: string; plannedId: string },
  ): Promise<ApplyMatchResult>
}

function tool<S extends z.ZodType>(definition: {
  name: string
  title: string
  description: string
  write: boolean
  destructive?: boolean
  schema: S
  run(deps: ConciliacaoDeps, ctx: ToolContext, args: z.infer<S>): Promise<unknown>
}): DomainTool<ConciliacaoDeps> {
  return defineTool<ConciliacaoDeps, S>({
    ...definition,
    async run(deps, ctx, args) {
      try {
        return await definition.run(deps, ctx, args)
      } catch (error) {
        if (
          error instanceof MatchingError ||
          error instanceof LedgerError ||
          error instanceof CardsError ||
          error instanceof RecurringError
        ) {
          throw new ToolError(error.message)
        }
        throw error
      }
    },
  })
}

const id = z.string().min(1)

export const CONCILIACAO_TOOLS: DomainTool<ConciliacaoDeps>[] = [
  tool({
    name: 'sugerir_transferencias_e_pagamentos',
    title: 'Sugerir transferências e pagamentos de fatura',
    description:
      'No período, aponta saídas e entradas que parecem transferência entre contas próprias e saídas que parecem pagamento de fatura (total ou parcial), com pontuação e motivos. Não grava nada. Sugestão com ambigua true precisa de confirmação do dono.',
    write: false,
    schema: z.object({ from: dateString, to: dateString }),
    async run(deps, ctx, args) {
      const { transfers, payments } = await deps.suggest(ctx.userId, {
        from: toNoonUtc(args.from),
        to: toNoonUtc(args.to),
      })
      return {
        transferencias: transfers.map((s) => ({
          idSaida: s.outgoing.id,
          idEntrada: s.incoming.id,
          valor: reais(s.incoming.amount),
          de: s.outgoing.accountName,
          para: s.incoming.accountName,
          dataSaida: s.outgoing.date,
          dataEntrada: s.incoming.date,
          descricoes: [s.outgoing.description, s.incoming.description],
          pontuacao: s.score,
          ambigua: s.ambiguous,
          motivos: s.reasons,
        })),
        pagamentosDeFatura: payments.map((s) => ({
          idLancamento: s.payment.id,
          idFatura: s.statement.statementId,
          conta: s.payment.accountName,
          cartao: s.statement.cardName,
          fatura: s.statement.statementKey,
          valor: reais(-s.payment.amount),
          emAberto: reais(s.statement.open),
          data: s.payment.date,
          descricao: s.payment.description,
          total: s.total,
          pontuacao: s.score,
          ambigua: s.ambiguous,
          motivos: s.reasons,
        })),
      }
    },
  }),
  tool({
    name: 'aplicar_sugestao_de_transferencia',
    title: 'Converter em transferência',
    description:
      'Substitui uma saída e uma entrada de mesmo valor por uma transferência entre as contas (deixa de contar como gasto e renda). Os ids dos lançamentos mudam. Confirme com o dono antes; para desfazer, excluir_transferencia apaga as duas pernas.',
    write: true,
    destructive: true,
    schema: z.object({ idSaida: id, idEntrada: id }),
    async run(deps, ctx, args) {
      const result = await deps.applyTransfer(ctx.userId, {
        outgoingId: args.idSaida,
        incomingId: args.idEntrada,
      })
      return { idSaida: result.outgoingId, idEntrada: result.incomingId }
    },
  }),
  tool({
    name: 'aplicar_sugestao_de_pagamento_de_fatura',
    title: 'Converter em pagamento de fatura',
    description:
      'Substitui uma saída da conta pelo pagamento (total ou parcial) da fatura indicada: sai do gasto e abate o em aberto. O id do lançamento muda. Confirme com o dono antes. Para várias faturas antigas, aplique uma de cada vez e gere as sugestões de novo.',
    write: true,
    destructive: true,
    schema: z.object({ idLancamento: id, idFatura: id }),
    async run(deps, ctx, args) {
      const { sourceTransactionId, statement } = await deps.applyCardPayment(ctx.userId, {
        transactionId: args.idLancamento,
        statementId: args.idFatura,
      })
      return {
        idLancamento: sourceTransactionId,
        fatura: statement.statementKey,
        situacao: statement.status,
        emAberto: reais(statement.open),
      }
    },
  }),
  tool({
    name: 'casar_lancamento_com_previsto',
    title: 'Casar lançamento com previsto',
    description:
      'Para o caso ambíguo: o previsto indicado vira o movimento real (valor, data e descrição do lançamento) e o lançamento avulso é removido, sem contar em dobro. O casamento manual não confere o valor: confira com o dono antes.',
    write: true,
    destructive: true,
    schema: z.object({ idLancamento: id, idPrevisto: id }),
    async run(deps, ctx, args) {
      const { transaction } = await deps.applyMatch(ctx.userId, {
        incomingId: args.idLancamento,
        plannedId: args.idPrevisto,
      })
      return {
        id: transaction.id,
        data: toDay(transaction.date),
        valor: reais(transaction.amount),
        situacao: transaction.status,
      }
    },
  }),
]
