/**
 * Registro de tools (ADR-025, ADR-033): a superfície que agentes externos enxergam. Cada tool é
 * um invólucro fino sobre um use-case; nenhuma regra de negócio mora aqui. O servidor MCP
 * (`src/app/api/mcp`) só publica e despacha o que este registro declara.
 */
import { z } from 'zod'

import type { ImportEntriesInput, ImportEntriesResult } from '@/server/modules/imports'
import { isLedgerError, isReservedTag, type UpdateTransactionInput } from '@/server/modules/ledger'
import {
  abatementEntries,
  isCardPaymentCredit,
  isRefund,
  type FinancialReport,
  type ReportTxn,
} from '@/server/modules/reports'

import { ESTORNOS_TOOLS, type EstornosDeps } from './domains/estornos'
import { CARTOES_TOOLS, type CartoesDeps } from './domains/cartoes'
import { CONCILIACAO_TOOLS, type ConciliacaoDeps } from './domains/conciliacao'
import { CONFERENCIA_TOOLS, type ConferenciaDeps } from './domains/conferencia'
import { IMPORTACAO_TOOLS, type ImportacaoDeps } from './domains/importacao'
import { REVISAO_TOOLS, type RevisaoDeps } from './domains/revisao'
import { RITUAL_TOOLS, type RitualDeps } from './domains/ritual'
import { VISOES_TOOLS, type VisoesDeps } from './domains/visoes'
import { CONTAS_TOOLS, type ContasDeps } from './domains/contas'
import { RECORRENCIAS_TOOLS, type RecorrenciasDeps } from './domains/recorrencias'
import { DIVIDAS_RENDA_TOOLS, type DividasRendaDeps } from './domains/dividas-renda'
import { PLANEJAMENTO_TOOLS, type PlanejamentoDeps } from './domains/planejamento'
import { REGRAS_TOOLS, type RegrasDeps } from './domains/regras'
import { RELATORIOS_TOOLS, type RelatoriosDeps } from './domains/relatorios'
import { TRANSPORTE_TOOLS, type TransporteDeps } from './domains/transporte'
import {
  CONFIRM_DUPLICATES_HELP,
  MAX_CONFIRMED,
  OFFSET_HELP,
  TRANSFER_ACCOUNTS_HELP,
  possibleDuplicatesPage,
  toTransferChoices,
  transferChoicesSchema,
  duplicateReason,
  possibleDuplicate,
  settlementReport,
} from './import-report'
import { refundFields } from './refund-fields'
import { dateString, ToolError, type DomainTool, type ToolContext } from './kit'
import { PERIOD_RETRY_HINT, withPeriodLock } from './period-lock'
import { withSpendingLimits } from './spending-limits'

export { ToolError, type ToolContext }

const periodSchema = z.object({
  from: dateString.describe('Primeiro dia do período, AAAA-MM-DD'),
  to: dateString.describe('Último dia do período, AAAA-MM-DD'),
})

const entrySchema = z.object({
  externalId: z
    .string()
    .min(1)
    .max(200)
    .describe(
      'Identificador estável do lançamento dentro da origem (ex.: "2027-01-05-001"). Reenviar o mesmo source + externalId nunca duplica.',
    ),
  date: dateString,
  amountCents: z
    .number()
    .int()
    .positive()
    .describe('Valor em centavos, sempre positivo (R$ 12,50 = 1250). O sentido vem de kind.'),
  kind: z
    .enum(['expense', 'income', 'refund'])
    .describe('expense: saída. income: entrada de renda. refund: estorno que abate um gasto.'),
  account: z.string().min(1).describe('Nome exato de uma conta existente ou criada neste lote.'),
  category: z
    .string()
    .nullish()
    .describe('Chave ou nome da categoria. Sem categoria, o lançamento fica para revisão.'),
  description: z.string().min(1).max(200).describe('Estabelecimento ou descrição curta.'),
  status: z
    .enum(['CLEARED', 'PENDING', 'PLANNED'])
    .optional()
    .describe('CLEARED (padrão): já aconteceu. PENDING: a confirmar. PLANNED: previsto.'),
  tags: z
    .array(z.string())
    .optional()
    .describe(
      'Forma de pagamento como tag: "credito", "debito" ou "pix". Em gasto de transporte, aceita também a finalidade: "trabalho" ou "pessoal".',
    ),
  notes: z.string().nullish(),
})

const importSchema = z.object({
  source: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(60)
    .describe(
      'Rótulo estável da origem em kebab-case, sem dados pessoais (ex.: "fatura-cartao-2027-01", "extrato-corrente-janeiro").',
    ),
  entries: z.array(entrySchema).min(1).max(2000),
  accounts: z
    .array(
      z.object({
        name: z.string().min(1).max(60),
        type: z.enum(['CHECKING', 'SAVINGS', 'WALLET', 'INVESTMENT', 'CREDIT_CARD', 'BUSINESS']),
        issuerKey: z.string().nullish(),
        creditLimit: z.number().int().positive().nullish().describe('Centavos; só CREDIT_CARD.'),
        closingDay: z.number().int().min(1).max(31).nullish(),
        dueDay: z.number().int().min(1).max(31).nullish(),
      }),
    )
    .optional()
    .describe('Contas a criar se ainda não existirem. Cartão exige limite e dias de fatura.'),
  categories: z
    .array(
      z.object({
        name: z.string().min(1).max(60),
        type: z.enum(['INCOME', 'EXPENSE']),
        nature: z.enum(['MUST', 'NEED', 'WANT']).nullish(),
        parent: z.string().nullish().describe('Chave ou nome da categoria pai.'),
      }),
    )
    .optional()
    .describe('Categorias a criar se ainda não existirem. Prefira as que já existem.'),
  dryRun: z
    .boolean()
    .optional()
    .describe('true: só confere e conta, sem gravar. Use antes de importar lotes grandes.'),
  forcarDuplicados: z
    .array(z.string().min(1).max(200))
    .max(100)
    .optional()
    .describe(
      'externalId de itens de duplicateEntries (forceable true) a gravar mesmo assim, por serem compras legítimas repetidas.',
    ),
  confirmarPossiveisDuplicados: z
    .array(z.string().min(1).max(200))
    .max(MAX_CONFIRMED)
    .optional()
    .describe(CONFIRM_DUPLICATES_HELP),
  offsetPossiveisDuplicados: z.number().int().min(0).optional().describe(OFFSET_HELP),
  contasDasTransferencias: transferChoicesSchema.optional().describe(TRANSFER_ACCOUNTS_HELP),
})

const listSchema = periodSchema.extend({
  account: z.string().optional().describe('Filtra pelo nome da conta.'),
  category: z.string().optional().describe('Filtra pelo nome ou chave da categoria (ou da raiz).'),
  search: z.string().optional().describe('Trecho da descrição.'),
  limit: z.number().int().min(1).max(500).optional().describe('Padrão 100.'),
  status: z.enum(['PLANNED', 'PENDING', 'CLEARED', 'RECONCILED']).optional(),
  incluirForaDoOrcamento: z
    .boolean()
    .optional()
    .describe(
      'true: inclui o que fica fora do orçamento (transferências, pagamentos de fatura, ajustes).',
    ),
  tipoDeEntrada: z
    .enum(['renda', 'estornos-e-reembolsos'])
    .optional()
    .describe('renda: só o que é renda. estornos-e-reembolsos: só dinheiro que abate gasto.'),
  cursor: z.string().min(1).optional().describe('proximoCursor da resposta anterior.'),
})

const updateSchema = z.object({
  id: z.string().min(1),
  category: z.string().nullish().describe('Nova categoria (chave ou nome); null remove.'),
  description: z.string().min(1).max(200).optional(),
  amountCents: z
    .number()
    .int()
    .min(-2_000_000_000)
    .max(2_000_000_000)
    .refine((value) => value !== 0, 'O valor não pode ser zero')
    .optional()
    .describe('Centavos, positivo; só em ADJUSTMENT leva sinal.'),
  date: dateString.optional(),
  // RECONCILED fica de fora: só o fluxo de conferência grava o que dá para desfazer.
  status: z.enum(['CLEARED', 'PENDING', 'PLANNED']).optional(),
  postedDate: dateString.nullable().optional().describe('Data de lançamento no banco; null limpa.'),
  merchantId: z.string().min(1).max(64).nullable().optional().describe('null remove.'),
  notes: z.string().trim().max(2000).nullable().optional().describe('null limpa.'),
  tags: z
    .array(z.string().trim().min(1).max(40))
    .max(20)
    .optional()
    .describe('Substitui as tags. A tag reservada "saldo-inicial" é ignorada.'),
  kind: z.enum(['EXPENSE', 'INCOME', 'FEE', 'INTEREST', 'ADJUSTMENT']).optional(),
})

const deleteSchema = z.object({ id: z.string().min(1) })

/** O que as tools precisam do resto do app; a borda (`./service`) liga ao Prisma real. */
export interface ToolDeps {
  getReport(userId: string, period: { from: string; to: string }): Promise<FinancialReport>
  listTxns(userId: string, period: { from: string; to: string }): Promise<ReportTxn[]>
  listAccounts(userId: string): Promise<Array<{ name: string; type: string; balance: number }>>
  listCategories(
    userId: string,
  ): Promise<Array<{ id: string; key: string; name: string; type: string; parent: string | null }>>
  importEntries(userId: string, input: ImportEntriesInput): Promise<ImportEntriesResult>
  updateTxn(
    userId: string,
    id: string,
    patch: {
      categoryId?: string | null
      description?: string
      amount?: number
      date?: Date
      status?: UpdateTransactionInput['status']
      postedDate?: Date | null
      merchantId?: string | null
      notes?: string | null
      tags?: string[]
      kind?: UpdateTransactionInput['kind']
    },
  ): Promise<void>
  deleteTxn(userId: string, id: string): Promise<void>
  /** Dependências das tools por domínio (`./domains`); a borda entrega todas. */
  dominios?: Partial<DomainDeps>
}

/** Dependências de cada domínio exposto no conector. */
export interface DomainDeps {
  contas: ContasDeps
  cartoes: CartoesDeps
  planejamento: PlanejamentoDeps
  dividasRenda: DividasRendaDeps
  regras: RegrasDeps
  conciliacao: ConciliacaoDeps
  relatorios: RelatoriosDeps
  conferencia: ConferenciaDeps
  importacao: ImportacaoDeps
  revisao: RevisaoDeps
  ritual: RitualDeps
  visoes: VisoesDeps
  estornos: EstornosDeps
  recorrencias: RecorrenciasDeps
  transporte: TransporteDeps
}

export interface ToolDefinition {
  name: string
  title: string
  description: string
  /** Tool de escrita: só é publicada com a escrita habilitada. */
  write: boolean
  destructive?: boolean
  schema: z.ZodType
  run(deps: ToolDeps, ctx: ToolContext, args: unknown): Promise<unknown>
}

function define<S extends z.ZodType>(tool: {
  name: string
  title: string
  description: string
  write: boolean
  destructive?: boolean
  schema: S
  run(deps: ToolDeps, ctx: ToolContext, args: z.infer<S>): Promise<unknown>
}): ToolDefinition {
  return { ...tool, run: (deps, ctx, args) => tool.run(deps, ctx, tool.schema.parse(args)) }
}

const reais = (cents: number) => Math.round(cents) / 100
const sumOf = (txns: readonly ReportTxn[]) => txns.reduce((sum, txn) => sum + txn.amount, 0)
const inCategory = (txn: ReportTxn, category: string) =>
  [txn.category, txn.rootCategory].some(
    (ref) => ref && (ref.key === category || norm(ref.name) === category),
  )
const isRefundEntry = (txn: ReportTxn) => txn.amount > 0 && isRefund(txn)
const isIncomeEntry = (txn: ReportTxn) =>
  txn.kind === 'INCOME' && txn.amount > 0 && !isRefund(txn) && !isCardPaymentCredit(txn)
const norm = (value: string) => value.trim().toLocaleLowerCase('pt-BR')

/** Travas do ledger chegam ao agente com a mensagem em português. */
async function ledgerGuard(run: () => Promise<void>): Promise<void> {
  try {
    await run()
  } catch (error) {
    if (isLedgerError(error)) throw new ToolError(error.message)
    throw error
  }
}

const BASE_TOOLS: readonly ToolDefinition[] = [
  define({
    name: 'resumo_financeiro',
    title: 'Resumo financeiro do período',
    description:
      'Entradas (só renda; estornos e reembolsos vêm à parte e já abatidos dos gastos), gastos, saldo, evolução mês a mês, gasto por categoria, por conta, maiores gastos e o diagnóstico (onde está errando e o que melhorar). Valores em reais.',
    write: false,
    schema: periodSchema,
    async run(deps, ctx, args) {
      const report = await deps.getReport(ctx.userId, args)
      return {
        periodo: report.period,
        totais: {
          entradas: reais(report.totals.income),
          estornosEReembolsos: reais(report.totals.refunds),
          gastos: reais(report.totals.expense),
          saldo: reais(report.totals.net),
          taxaDeSobra: report.totals.savingsRate,
          lancamentos: report.totals.count,
          gastoMedioMensal: reais(report.totals.averageMonthlyExpense),
        },
        porMes: report.byMonth.map((point) => ({
          mes: point.month,
          entradas: reais(point.income),
          gastos: reais(point.expense),
          saldo: reais(point.net),
        })),
        porCategoria: report.byCategory.map((slice) => ({
          categoria: slice.name,
          total: reais(slice.total),
          fatia: Math.round(slice.share * 1000) / 10,
          lancamentos: slice.count,
        })),
        entradasPorFonte: report.incomeBySource.map((item) => ({
          fonte: item.name,
          total: reais(item.total),
        })),
        porConta: report.byAccount.map((item) => ({ conta: item.name, total: reais(item.total) })),
        maioresGastos: report.biggest.map((line) => ({
          data: line.date,
          descricao: line.description,
          valor: reais(-line.amount),
          categoria: line.category,
        })),
        aindaNaoEfetivados: report.upcoming.map((line) => ({
          data: line.date,
          descricao: line.description,
          valor: reais(line.amount),
          situacao: line.status,
        })),
        diagnostico: report.insights.map((insight) => ({
          gravidade: insight.tone,
          titulo: insight.title,
          detalhe: insight.detail,
          acao: insight.action,
        })),
      }
    },
  }),
  define({
    name: 'listar_lancamentos',
    title: 'Listar lançamentos',
    description:
      'Lançamentos do período, do mais recente ao mais antigo, com filtros por conta, categoria, texto e situação. Valor em reais, assinado (negativo = saída). Sem incluirForaDoOrcamento, transferências e ajustes não aparecem. papel marca estorno e reembolso (nunca são renda); no reembolso, partes, valorLigado e faltaLigar; no gasto, situacaoDeEstorno, valorDevolvido e valorQueFicou. soma pode diferir da soma das linhas quando há reembolso dividido ou devolução de gasto fora do orçamento. Detalhes em detalhar_lancamento.',
    write: false,
    schema: listSchema,
    async run(deps, ctx, args) {
      const txns = await deps.listTxns(ctx.userId, args)
      const account = args.account ? norm(args.account) : null
      const category = args.category ? norm(args.category) : null
      const search = args.search ? norm(args.search) : null
      const matches = txns
        .filter((txn) => args.incluirForaDoOrcamento || !txn.excludeFromBudget)
        .filter((txn) => !args.status || txn.status === args.status)
        .filter((txn) => !account || norm(txn.account.name) === account)
        .filter(
          (txn) => !category || abatementEntries(txn).some((entry) => inCategory(entry, category)),
        )
        .filter((txn) => !search || norm(txn.description).includes(search))
        .filter(
          (txn) =>
            !args.tipoDeEntrada ||
            (args.tipoDeEntrada === 'renda' ? isIncomeEntry(txn) : isRefundEntry(txn)),
        )
        .reverse()
      const limit = args.limit ?? 100
      let start = 0
      if (args.cursor) {
        const at = matches.findIndex((txn) => txn.id === args.cursor)
        if (at < 0) throw new ToolError('Cursor inválido para este período e estes filtros.')
        start = at + 1
      }
      const page = matches.slice(start, start + limit)
      // O reembolso dividido soma por parte: só as da categoria pedida e, sem
      // `incluirForaDoOrcamento`, só as que contam no orçamento.
      const entries = matches
        .flatMap(abatementEntries)
        .filter((entry) => args.incluirForaDoOrcamento || !entry.excludeFromBudget)
        .filter((entry) => !category || inCategory(entry, category))
      return {
        total: matches.length,
        soma: reais(sumOf(entries)),
        totalRenda: reais(sumOf(entries.filter(isIncomeEntry))),
        totalEstornosEReembolsos: reais(sumOf(entries.filter(isRefundEntry))),
        ...(start + limit < matches.length ? { proximoCursor: page[page.length - 1]!.id } : {}),
        lancamentos: page.map((txn) => ({
          id: txn.id,
          data: txn.date.toISOString().slice(0, 10),
          descricao: txn.description,
          valor: reais(txn.amount),
          categoria: txn.category?.name ?? null,
          conta: txn.account.name,
          situacao: txn.status,
          tags: txn.tags,
          ...(txn.excludeFromBudget ? { foraDoOrcamento: true } : {}),
          ...refundFields(txn),
        })),
      }
    },
  }),
  define({
    name: 'listar_contas_e_categorias',
    title: 'Contas e categorias cadastradas',
    description:
      'Nomes de contas e categorias válidos. Consulte antes de importar para usar exatamente os nomes que já existem.',
    write: false,
    schema: z.object({}),
    async run(deps, ctx) {
      const [accounts, categories] = await Promise.all([
        deps.listAccounts(ctx.userId),
        deps.listCategories(ctx.userId),
      ])
      return {
        contas: accounts.map((account) => ({ nome: account.name, tipo: account.type })),
        categorias: categories.map((category) => ({
          chave: category.key,
          nome: category.name,
          tipo: category.type,
          pai: category.parent,
        })),
      }
    },
  }),
  define({
    name: 'importar_lancamentos',
    title: 'Importar lançamentos',
    description: [
      'Grava ganhos e gastos lidos de extratos e faturas. Idempotente: o mesmo source + externalId nunca entra duas vezes.',
      'Fluxo: listar_contas_e_categorias, monte o lote, simule com dryRun true, mostre ao dono e só então grave.',
      'Ficam de fora por padrão, cada um com o parâmetro que libera:',
      'duplicateEntries com forceable true: forcarDuplicados;',
      'possiveisDuplicados (parecidos, soma do dia, pagamento ou transferência em data próxima): confirmarPossiveisDuplicados;',
      'transferenciasSemPar e transferenciasPossiveis com gravado=false: contasDasTransferencias;',
      'reconciledPeriodEntries: permitirPeriodoConferido.',
      'Libere só o que o dono confirmar. pagamentosDeFaturaPendentes: use pagar_fatura.',
      'Diga o saldoDivergenteDoBanco e siga o oQueFazer e a instrucao de cada item.',
      'Não envie transferências entre contas próprias, pagamento de fatura nem reembolsos de terceiros. Compra no cartão: data da compra e conta do cartão; estorno é refund.',
      'Nada novo: batchId null; não desfaça o previousBatchId por isso.',
    ].join(' '),
    write: true,
    schema: importSchema,
    async run(
      deps,
      ctx,
      {
        forcarDuplicados,
        confirmarPossiveisDuplicados,
        contasDasTransferencias,
        offsetPossiveisDuplicados,
        ...args
      },
    ) {
      const {
        skippedByPossibleDuplicate,
        recognizedTransfers,
        possibleTransfers,
        unpairedTransfers,
        recognizedCardPayments,
        pendingCardPayments,
        linkedRefunds,
        possibleRefunds,
        ownerConfigured,
        possibleDuplicates,
        possibleDuplicatesTotal,
        possibleDuplicatesHasMore,
        leftOutCents,
        ...rest
      } = await deps.importEntries(ctx.userId, {
        ...args,
        forceDuplicates: forcarDuplicados,
        confirmPossibleDuplicates: confirmarPossiveisDuplicados,
        possibleDuplicatesOffset: offsetPossiveisDuplicados,
        transferAccounts: toTransferChoices(contasDasTransferencias),
      })
      const result = {
        ...rest,
        duplicateEntries: rest.duplicateEntries.map((entry) => ({
          ...entry,
          ...duplicateReason(entry.reason),
        })),
        possibleDuplicates,
        possiveisDuplicados: possibleDuplicates.map(possibleDuplicate),
        ...possibleDuplicatesPage(
          possibleDuplicatesTotal,
          possibleDuplicatesHasMore,
          offsetPossiveisDuplicados,
        ),
        ...settlementReport({
          skippedByPossibleDuplicate,
          recognizedTransfers,
          possibleTransfers,
          unpairedTransfers,
          recognizedCardPayments,
          pendingCardPayments,
          linkedRefunds,
          possibleRefunds,
          ownerConfigured,
          leftOutCents,
        }),
      }
      if (!result.skippedByReconciledPeriod) return result
      return {
        ...result,
        reconciledPeriodNotice: `${result.skippedByReconciledPeriod} item(ns) em período já conferido ficam de fora (ver reconciledPeriodEntries). ${PERIOD_RETRY_HINT}`,
      }
    },
  }),
  define({
    name: 'atualizar_lancamento',
    title: 'Corrigir um lançamento',
    description:
      'Corrige categoria, descrição, valor, data, tipo, situação, notas, tags, data de lançamento ou estabelecimento de um lançamento (id vem de listar_lancamentos). Lançamento conciliado (conferido) só aceita rótulos: valor, data, data de compensação (postedDate), tipo, situação e conta são recusados até desfazer_conferencia. Não marca como conferido: isso é só por conferir_saldo. Não mude o valor de um ajuste de saldo: refaça a conferência com conferir_saldo.',
    write: true,
    schema: updateSchema,
    async run(deps, ctx, args) {
      let categoryId: string | null | undefined
      if (args.category === null) categoryId = null
      else if (args.category !== undefined) {
        const wanted = norm(args.category)
        const categories = await deps.listCategories(ctx.userId)
        const found = categories.find(
          (category) => category.key === wanted || norm(category.name) === wanted,
        )
        if (!found) throw new ToolError(`Categoria não encontrada: ${args.category}.`)
        categoryId = found.id
      }
      const patch = {
        ...(args.postedDate !== undefined
          ? {
              postedDate: args.postedDate ? new Date(`${args.postedDate}T12:00:00.000Z`) : null,
            }
          : {}),
        ...(args.merchantId !== undefined ? { merchantId: args.merchantId } : {}),
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
        ...(args.tags !== undefined ? { tags: args.tags } : {}),
        ...(args.kind ? { kind: args.kind } : {}),
        ...(categoryId !== undefined ? { categoryId } : {}),
        ...(args.description ? { description: args.description } : {}),
        ...(args.amountCents ? { amount: args.amountCents } : {}),
        ...(args.date ? { date: new Date(`${args.date}T12:00:00.000Z`) } : {}),
        ...(args.status ? { status: args.status } : {}),
      }
      await ledgerGuard(() => deps.updateTxn(ctx.userId, args.id, patch))
      return {
        ok: true,
        id: args.id,
        ...(args.tags?.some(isReservedTag)
          ? { avisos: ['A tag "saldo-inicial" é reservada pelo sistema e foi ignorada.'] }
          : {}),
      }
    },
  }),
  define({
    name: 'excluir_lancamento',
    title: 'Excluir um lançamento',
    description:
      'Apaga um lançamento de forma definitiva. Use só quando o dono pedir ou para desfazer um lançamento importado por engano. Não use em parcela de compra no cartão (use excluir_compra_no_cartao), em transferência (use excluir_transferencia) nem em ajuste criado por conferir_saldo.',
    write: true,
    destructive: true,
    schema: deleteSchema,
    async run(deps, ctx, args) {
      await ledgerGuard(() => deps.deleteTxn(ctx.userId, args.id))
      return { ok: true, id: args.id }
    },
  }),
]

/** Liga as tools de um domínio às dependências dele dentro de `ToolDeps.dominios`. */
function fromDomain<K extends keyof DomainDeps>(
  key: K,
  tools: readonly DomainTool<DomainDeps[K]>[],
): ToolDefinition[] {
  return tools.map((tool) => ({
    ...tool,
    run(deps, ctx, args) {
      const domainDeps = deps.dominios?.[key]
      if (!domainDeps) throw new ToolError('Esta função não está disponível neste servidor.')
      return tool.run(domainDeps as DomainDeps[K], ctx, args)
    },
  }))
}

const ALL_TOOLS: readonly ToolDefinition[] = [
  ...BASE_TOOLS,
  ...fromDomain('contas', CONTAS_TOOLS),
  ...fromDomain('cartoes', CARTOES_TOOLS),
  ...fromDomain('planejamento', PLANEJAMENTO_TOOLS),
  ...fromDomain('dividasRenda', DIVIDAS_RENDA_TOOLS),
  ...fromDomain('regras', REGRAS_TOOLS),
  ...fromDomain('conciliacao', CONCILIACAO_TOOLS),
  ...fromDomain('relatorios', RELATORIOS_TOOLS),
  ...fromDomain('conferencia', CONFERENCIA_TOOLS),
  ...fromDomain('importacao', IMPORTACAO_TOOLS),
  ...fromDomain('revisao', REVISAO_TOOLS),
  ...fromDomain('ritual', RITUAL_TOOLS),
  ...fromDomain('visoes', VISOES_TOOLS),
  ...fromDomain('estornos', ESTORNOS_TOOLS),
  ...fromDomain('recorrencias', RECORRENCIAS_TOOLS),
  ...fromDomain('transporte', TRANSPORTE_TOOLS),
]

/** `limitesDoCiclo` envolve a trava por fora. */
export const TOOLS: readonly ToolDefinition[] =
  ALL_TOOLS.map(withPeriodLock).map(withSpendingLimits)

export function listTools(opts: { writeEnabled: boolean }): ToolDefinition[] {
  return TOOLS.filter((tool) => opts.writeEnabled || !tool.write)
}

export function findTool(name: string, opts: { writeEnabled: boolean }): ToolDefinition | null {
  return listTools(opts).find((tool) => tool.name === name) ?? null
}
