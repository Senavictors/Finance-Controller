/**
 * Tools da conciliação (FC2-F1-12, ADR-025): desfazer a conferência, explicar a diferença e
 * ver o que está travado. Só traduz nomes e formatos: as regras moram no módulo `ledger`.
 */
import { z } from 'zod'

import type { AccountView } from '@/server/modules/accounts'
import {
  LedgerError,
  type FindSuspectsInput,
  type LedgerTxn,
  type SuspectsResult,
  type UndoReconciliationInput,
  type UndoReconciliationResult,
} from '@/server/modules/ledger'

import { ToolError, dateString, defineTool, norm, reais, toDay, toNoonUtc } from '../kit'
import type { DomainTool, ToolContext } from '../kit'

export interface ConferenciaDeps {
  /** Inclui as arquivadas. */
  listAccounts(userId: string): Promise<{ accounts: AccountView[] }>
  undoReconciliation(
    userId: string,
    input: UndoReconciliationInput,
  ): Promise<UndoReconciliationResult>
  findSuspects(userId: string, input: FindSuspectsInput): Promise<SuspectsResult>
  listLockedTransactions(userId: string, accountId: string): Promise<LedgerTxn[]>
}

/** Converte erros do ledger (mensagens já em pt-BR) em `ToolError`. */
function tool<S extends z.ZodType>(definition: {
  name: string
  title: string
  description: string
  write: boolean
  destructive?: boolean
  schema: S
  run(deps: ConferenciaDeps, ctx: ToolContext, args: z.infer<S>): Promise<unknown>
}): DomainTool<ConferenciaDeps> {
  return defineTool<ConferenciaDeps, S>({
    ...definition,
    async run(deps, ctx, args) {
      try {
        return await definition.run(deps, ctx, args)
      } catch (error) {
        if (error instanceof LedgerError) throw new ToolError(error.message)
        throw error
      }
    },
  })
}

const collapse = (value: string) => norm(value).replace(/\s+/g, ' ')

async function findAccount(deps: ConferenciaDeps, userId: string, name: string) {
  const { accounts } = await deps.listAccounts(userId)
  const found = accounts.find((account) => collapse(account.name) === collapse(name))
  if (!found) throw new ToolError(`Conta não encontrada: ${name}.`)
  return found
}

const accountName = z.string().min(1).max(60).describe('Nome da conta.')

const item = (txn: {
  id: string
  date: Date
  amount: number
  description: string
  status: string
}) => ({
  id: txn.id,
  data: toDay(txn.date),
  valor: reais(txn.amount),
  descricao: txn.description,
  situacao: txn.status,
})

export const CONFERENCIA_TOOLS: DomainTool<ConferenciaDeps>[] = [
  tool({
    name: 'desfazer_conferencia',
    title: 'Desfazer conferência de saldo',
    description:
      'Desfaz a última conferência da conta: destrava os lançamentos que ela travou e apaga o ajuste que ela criou. Informe a data da conferência (de listar_conferencias); repetir não faz nada. Confirme com o dono antes.',
    write: true,
    destructive: true,
    schema: z.object({
      account: accountName,
      date: dateString.describe('Data da conferência a desfazer.'),
    }),
    async run(deps, ctx, args) {
      const account = await findAccount(deps, ctx.userId, args.account)
      const result = await deps.undoReconciliation(ctx.userId, {
        accountId: account.id,
        asOfDate: toNoonUtc(args.date),
      })
      return {
        conta: account.name,
        data: toDay(result.asOfDate),
        jaEstavaDesfeita: result.alreadyUndone,
        lancamentosDestravados: result.unlockedCount,
        ajusteRemovido: result.removedAdjustment ? reais(result.removedAdjustment.amount) : null,
      }
    },
  }),
  tool({
    name: 'listar_suspeitos_da_conferencia',
    title: 'O que pode explicar a diferença',
    description:
      'Dado o saldo do banco numa data, lista lançamentos que podem explicar a diferença (pendentes, duplicatas, valor igual, vencidos), com o motivo. Não altera nada.',
    write: false,
    schema: z.object({
      account: accountName,
      date: dateString,
      bankBalanceCents: z
        .number()
        .int()
        .min(-2_000_000_000)
        .max(2_000_000_000)
        .describe('Saldo real no banco, em centavos, com sinal (dívida de cartão é negativa).'),
    }),
    async run(deps, ctx, args) {
      const account = await findAccount(deps, ctx.userId, args.account)
      const { difference, suspects } = await deps.findSuspects(ctx.userId, {
        accountId: account.id,
        asOfDate: toNoonUtc(args.date),
        bankBalance: args.bankBalanceCents,
      })
      return {
        conta: account.name,
        data: args.date,
        diferenca: reais(difference),
        suspeitos: suspects.map((s) => ({
          tipo: s.kind,
          motivo: s.reason,
          soma: reais(s.amountSum),
          lancamentos: s.items.map(item),
        })),
      }
    },
  }),
  tool({
    name: 'listar_lancamentos_travados',
    title: 'Lançamentos travados por conferência',
    description:
      'Lançamentos conciliados de uma conta, mais recentes primeiro. Valor, data e conta deles só mudam depois de desfazer_conferencia.',
    write: false,
    schema: z.object({
      account: accountName,
      limit: z.number().int().min(1).max(500).optional().describe('Padrão 50.'),
    }),
    async run(deps, ctx, args) {
      const account: AccountView = await findAccount(deps, ctx.userId, args.account)
      const rows = await deps.listLockedTransactions(ctx.userId, account.id)
      return {
        conta: account.name,
        total: rows.length,
        lancamentos: rows.slice(0, args.limit ?? 50).map(item),
      }
    },
  }),
]
