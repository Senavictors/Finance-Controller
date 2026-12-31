/**
 * Tools do planejamento (ADR-025, ADR-033; FC2-EX-02): Disponível, recorrências, metas e
 * orçamento Flex. Invólucros finos: resolvem nomes para ids, chamam um use-case e formatam a
 * saída em reais. Nenhuma regra de negócio nem Prisma aqui (ver `./planejamento-deps`).
 */
import { z } from 'zod'

import type { RunOnce } from '@/server/modules/idempotency'
import type {
  AvailableView,
  BudgetCycleView,
  BudgetLineView,
  FlexView,
  UpsertBudgetCycleInput,
  UpsertBudgetLineInput,
} from '@/server/modules/budget'
import { isBudgetError } from '@/server/modules/budget'
import { createBudgetLineSchema } from '@/server/modules/budget/http/schemas'
import { BUDGET_BUCKETS, MAX_BUDGET_CENTS } from '@/server/modules/budget/domain/types'
import { isCardsError } from '@/server/modules/cards'
import { isDebtError } from '@/server/modules/debts'
import {
  GOAL_KINDS,
  isGoalError,
  type AddContributionInput,
  type AddContributionResult,
  type ConvertWishInput,
  type ConvertWishResult,
  type CreateGoalInput,
  type GoalKind,
  type GoalView,
  type UpdateGoalInput,
} from '@/server/modules/goals'
import { isLedgerError } from '@/server/modules/ledger'
import {
  SERIES_KINDS,
  isRecurringError,
  type ConfirmPlannedInput,
  type CreateSeriesInput,
  type DailyJobResult,
  type OutstandingItem,
  type SeriesResult,
  type SeriesView,
  type UpdateSeriesInput,
} from '@/server/modules/recurring'

import {
  RETRY_HINT,
  ToolError,
  dateString,
  defineTool,
  norm,
  reais,
  toDay,
  toNoonUtc,
  once,
  operationKey,
} from '../kit'
import type { DomainTool } from '../kit'
import { categoryLabel, categoryNamer, limitsOut } from '../spending-limits'

interface AccountRef {
  id: string
  name: string
  isArchived: boolean
}

interface CategoryRef {
  id: string
  key: string
  name: string
}

interface DebtRef {
  id: string
  name: string
}

export interface PlanejamentoDeps {
  runOnce: RunOnce
  /** Hoje em `America/Sao_Paulo`, `AAAA-MM-DD`. */
  today(): string
  /** Inclui as arquivadas (para nomear o que já existe). */
  listAccounts(userId: string): Promise<AccountRef[]>
  listCategories(userId: string): Promise<CategoryRef[]>
  listDebts(userId: string): Promise<DebtRef[]>
  getAvailable(userId: string, today: string): Promise<AvailableView>

  listSeries(userId: string, activeOnly: boolean): Promise<SeriesView[]>
  createSeries(userId: string, input: CreateSeriesInput): Promise<SeriesResult>
  updateSeries(userId: string, id: string, input: UpdateSeriesInput): Promise<SeriesResult>
  deactivateSeries(userId: string, id: string): Promise<{ removed: number }>
  listOutstanding(userId: string, today: string): Promise<OutstandingItem[]>
  /** Job diário de recorrências, só para este usuário. */
  runDailyJob(userId: string): Promise<DailyJobResult>
  confirmPlanned(
    userId: string,
    input: ConfirmPlannedInput,
  ): Promise<{
    transaction: { id: string; amount: number; date: Date; description: string; status: string }
  }>

  listGoals(
    userId: string,
    options: { kind?: GoalKind; includeArchived?: boolean },
  ): Promise<GoalView[]>
  createGoal(userId: string, input: CreateGoalInput): Promise<GoalView>
  updateGoal(userId: string, id: string, input: UpdateGoalInput): Promise<GoalView>
  archiveGoal(userId: string, id: string): Promise<GoalView>
  addContribution(
    userId: string,
    id: string,
    input: AddContributionInput,
  ): Promise<AddContributionResult>
  reorderPriorities(userId: string, orderedIds: string[]): Promise<GoalView[]>
  convertWishToPurchase(
    userId: string,
    id: string,
    input: ConvertWishInput,
  ): Promise<ConvertWishResult>

  getBudgetCycle(userId: string, today: string): Promise<BudgetCycleView>
  getFlex(userId: string, today: string): Promise<FlexView>
  upsertBudgetCycle(userId: string, input: UpsertBudgetCycleInput): Promise<BudgetCycleView>
  upsertBudgetLine(userId: string, input: UpsertBudgetLineInput): Promise<BudgetLineView>
  removeBudgetLine(userId: string, id: string, today: string): Promise<void>
}

// ---- entrada ---------------------------------------------------------------------------

const MAX_CENTS = 2_000_000_000

const isRealDate = (value: string) => {
  const date = toNoonUtc(value)
  return !Number.isNaN(date.getTime()) && toDay(date) === value
}
const day = dateString.refine(isRealDate, 'Data inexistente').describe('Data AAAA-MM-DD')
const id = z.string().min(1).max(64)
const positiveCents = z
  .number()
  .int()
  .positive()
  .max(MAX_CENTS)
  .describe('Valor em centavos inteiros, positivo (R$ 12,50 = 1250).')
const budgetCents = z.number().int().min(0).max(MAX_BUDGET_CENTS)
const accountName = z.string().min(1).describe('Nome exato de uma conta existente.')
const categoryName = z.string().min(1).describe('Chave ou nome de uma categoria existente.')
const debtName = z.string().min(1).describe('Nome de uma dívida ativa.')
const tolerancePct = z
  .number()
  .int()
  .min(0)
  .max(100)
  .describe('Variação de valor aceita para casar o lançamento com o previsto, em %.')
const toleranceDays = z.number().int().min(0).max(30).describe('Variação de data aceita, em dias.')

// ---- apoio -----------------------------------------------------------------------------

/** Erro de domínio conhecido vira `ToolError` (mensagem já em pt-BR); o resto sobe como está. */
async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (
      isRecurringError(error) ||
      isGoalError(error) ||
      isBudgetError(error) ||
      isLedgerError(error) ||
      isCardsError(error) ||
      isDebtError(error)
    ) {
      throw new ToolError(error.message)
    }
    throw error
  }
}

function only<T>(matches: T[], what: string, wanted: string): T {
  if (matches.length === 1) return matches[0]!
  throw new ToolError(
    matches.length === 0
      ? `${what} não encontrada: ${wanted}.`
      : `Há mais de um resultado para ${what.toLowerCase()} "${wanted}"; renomeie ou use um identificador único.`,
  )
}

async function accountId(deps: PlanejamentoDeps, userId: string, name: string): Promise<string> {
  const matches = (await deps.listAccounts(userId)).filter((a) => norm(a.name) === norm(name))
  const active = matches.filter((a) => !a.isArchived)
  return only(active.length > 0 ? active : matches, 'Conta', name).id
}

async function categoryId(deps: PlanejamentoDeps, userId: string, name: string): Promise<string> {
  const categories = await deps.listCategories(userId)
  const byKey = categories.filter((c) => c.key === norm(name))
  const matches = byKey.length > 0 ? byKey : categories.filter((c) => norm(c.name) === norm(name))
  return only(matches, 'Categoria', name).id
}

async function debtId(deps: PlanejamentoDeps, userId: string, name: string): Promise<string> {
  const matches = (await deps.listDebts(userId)).filter((d) => norm(d.name) === norm(name))
  return only(matches, 'Dívida', name).id
}

/** `undefined` = não mexer; `null` = limpar; texto = resolver. */
async function optionalRef(
  value: string | null | undefined,
  resolve: (name: string) => Promise<string>,
): Promise<string | null | undefined> {
  return typeof value === 'string' ? resolve(value) : value
}

/** Remove chaves `undefined`: os use-cases distinguem "omitido" de "limpar". */
function defined<T extends object>(input: T): T {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as T
}

async function names(deps: PlanejamentoDeps, userId: string) {
  const [accounts, categories] = await Promise.all([
    deps.listAccounts(userId),
    deps.listCategories(userId),
  ])
  const account = new Map(accounts.map((a) => [a.id, a.name]))
  const category = new Map(categories.map((c) => [c.id, c.name]))
  return {
    account: (ref: string | null) => (ref === null ? null : (account.get(ref) ?? null)),
    category: (ref: string | null) => (ref === null ? null : (category.get(ref) ?? null)),
  }
}

type Names = Awaited<ReturnType<typeof names>>

function seriesOut(series: SeriesView | SeriesResult['series'], name: Names) {
  const date = (value: string | Date | null) =>
    value === null || typeof value === 'string' ? value : toDay(value)
  return {
    id: series.id,
    tipo: series.kind,
    nome: series.name,
    valor: reais(Math.abs(series.amount)),
    conta: name.account(series.accountId),
    contaDestino: name.account(series.toAccountId),
    categoria: name.category(series.categoryId),
    regra: series.rrule,
    inicio: date(series.dtstart),
    fim: date(series.until),
    proximaData: 'nextDate' in series ? series.nextDate : undefined,
    ativa: series.isActive,
    confirmaSozinha: series.autoConfirm,
    toleranciaDeValorPct: series.amountTolerancePct,
    toleranciaDeDias: series.dayTolerance,
    estabelecimentoId: series.merchantId,
  }
}

function goalOut(goal: GoalView, name: Names) {
  const progress = goal.progress
  return {
    id: goal.id,
    tipo: goal.kind,
    nome: goal.name,
    situacao: goal.status,
    alvo: reais(goal.targetCents),
    poupado: reais(goal.savedCents),
    percentual: progress.percent,
    falta: reais(progress.remainingCents),
    necessarioPorMes:
      progress.monthlyNeededCents === null ? null : reais(progress.monthlyNeededCents),
    prazo: goal.targetDate,
    previsao: progress.etaDate,
    prioridade: goal.priority,
    conta: name.account(goal.accountId),
    categoria: name.category(goal.categoryId),
    alvoAtingido: goal.reached,
    comprado: goal.purchased,
    dividaRemovida: goal.loanMissing,
    observacoes: goal.notes,
  }
}

async function goalResult(deps: PlanejamentoDeps, userId: string, goal: GoalView) {
  return { meta: goalOut(goal, await names(deps, userId)) }
}

const dueOut = (item: AvailableView['dueItems'][number]) => ({
  id: item.id,
  data: item.date,
  descricao: item.label,
  sentido: item.kind === 'INFLOW' ? 'entrada' : 'saída',
  origem: item.source,
  valor: reais(item.amountCents),
  vencido: item.isOverdue,
})

const totalsOut = (cycle: BudgetCycleView, limits: FlexView['limits']) => ({
  fixas: reais(cycle.totals.fixedCents),
  provisaoNaoMensais: reais(cycle.totals.nonMonthlyProvisionCents),
  // Sem o sublimite: ele já está dentro do limite da mãe.
  flexPlanejadoNasLinhas: reais(limits.allocatedCents),
})

const lineOut = (line: BudgetLineView, name: Names) => ({
  id: line.id,
  balde: line.bucket,
  nome: line.label,
  categoria: name.category(line.categoryId),
  planejado: reais(line.plannedCents),
  pesoNoCiclo: reais(line.cyclePlannedCents),
})

// ---- tools -----------------------------------------------------------------------------

export const PLANEJAMENTO_TOOLS: DomainTool<PlanejamentoDeps>[] = [
  defineTool({
    name: 'consultar_disponivel',
    title: 'Quanto posso gastar (Disponível)',
    description:
      'Quanto o dono ainda pode gastar no ciclo e por dia, a próxima renda, as obrigações já consideradas (previstos, faturas, parcelas), o modo Aperto e os atrasados, a série de caixa dia a dia, o piso do cheque especial e o uso dele. O id dos itens previstos serve para confirmar_previsto (não o de fatura, origem STATEMENT, nem o de parcela calculada, com "#"). É a resposta para "posso gastar?". Para "posso gastar com X?", vale o limite de X em limites.itens (campo cabe; sem limite próprio, o de Lazer e outros); podeGastar é o total do ciclo. limites.faltaCobrir é quanto os restantes dos limites passam do livre. Valores em reais.',
    write: false,
    schema: z.object({}),
    run: (deps: PlanejamentoDeps, ctx) =>
      guard(async () => {
        const view = await deps.getAvailable(ctx.userId, deps.today())
        const cash = view.cashBreakdown
        const name = await names(deps, ctx.userId)
        return {
          hoje: view.today,
          modo: view.mode === 'APERTO' ? 'Aperto' : 'Normal',
          estado: view.state,
          ciclo: {
            inicio: view.cycle.start,
            fim: view.cycle.end,
            diasRestantes: view.cycle.daysRemaining,
          },
          podeGastar: reais(view.freeCents),
          porDia: reais(view.perDayCents),
          limitadoPor: view.limitedBy,
          proximaRenda: view.nextIncomeDate,
          caixaNoFimDoCiclo: reais(view.cashEndOfCycleCents),
          composicaoDoCaixa: {
            saldoEmContas: reais(cash.balanceCents),
            entradasPrevistas: reais(cash.inflowsCents),
            faturas: reais(cash.statementsCents),
            contasFixas: reais(cash.fixedCents),
            parcelasDeEmprestimo: reais(cash.installmentsCents),
            impostos: reais(cash.taxCents),
          },
          flex: {
            definido: !(view.budget.isVirtual && view.budget.flexCents === 0),
            valor: reais(view.budget.flexCents),
            gasto: reais(view.budget.spentFlexCents),
            colchao: reais(view.budget.cushionCents),
            ritmo: view.pace,
          },
          aviso:
            view.budget.isVirtual && view.budget.flexCents === 0
              ? 'O Flex ainda não foi definido: o valor disponível não reflete um orçamento. Use definir_flex.'
              : null,
          aperto: view.squeeze && {
            dataDaRenda: view.squeeze.incomeDate,
            venceAntes: reais(view.squeeze.dueBeforeCents),
            disponivelAgora: reais(view.squeeze.availableNowCents),
            falta: reais(view.squeeze.shortfallCents),
            itens: view.squeeze.dueBefore.map(dueOut),
          },
          obrigacoes: view.dueItems.map(dueOut),
          atrasados: view.outstanding.map((item) => ({
            ...dueOut(item),
            diasEmAtraso: item.daysOverdue,
          })),
          menorSaldoProjetado: reais(view.minBalanceCents),
          primeiraDataAbaixoDoLimite: view.firstBelowFloorDate,
          premissas: view.budget.assumptions.map((a) => a.message),
          limites: {
            ...limitsOut(view.limits, categoryLabel(name.category)),
            faltaCobrir: reais(view.limits.uncoveredCents),
          },
          cashSeries: view.cashSeries.map((point) => ({
            data: point.date,
            saldo: reais(point.balanceCents),
            eventos: point.events.map(dueOut),
          })),
          pisoDoSaldo: reais(view.floorCents),
          overdraftUse: view.overdraftUse.map((use) => ({
            conta: name.account(use.accountId),
            usado: reais(use.usedCents),
            limite: reais(use.limitCents),
          })),
        }
      }),
  }),

  // ---- recorrências --------------------------------------------------------------------
  defineTool({
    name: 'listar_recorrencias',
    title: 'Listar recorrências',
    description:
      'Contas fixas, assinaturas, rendas e transferências que se repetem, com id, valor em reais e próxima data.',
    write: false,
    schema: z.object({
      includeInactive: z.boolean().optional().describe('true: inclui as desativadas.'),
    }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        const [series, name] = await Promise.all([
          deps.listSeries(ctx.userId, !args.includeInactive),
          names(deps, ctx.userId),
        ])
        return { recorrencias: series.map((s) => seriesOut(s, name)) }
      }),
  }),
  defineTool({
    name: 'criar_recorrencia',
    title: 'Criar recorrência',
    description:
      'Cria algo que se repete e já gera os previstos dos próximos 90 dias. Informe dayOfMonth (mensal) OU rrule. ' +
      RETRY_HINT,
    write: true,
    schema: z.object({
      kind: z
        .enum(SERIES_KINDS)
        .describe(
          'BILL: conta fixa. SUBSCRIPTION: assinatura. INCOME: entrada. TRANSFER: entre contas (exige toAccount). LOAN_INSTALLMENT: parcela de dívida. TAX: imposto.',
        ),
      name: z.string().trim().min(1).max(255),
      amountCents: positiveCents,
      account: accountName,
      toAccount: accountName.optional().describe('Destino; só TRANSFER.'),
      category: categoryName.optional(),
      debt: debtName.optional(),
      dayOfMonth: z.union([z.number().int().min(1).max(31), z.literal('LAST')]).optional(),
      rrule: z.string().min(1).max(500).optional().describe('RRULE, ex.: FREQ=WEEKLY;BYDAY=MO.'),
      startDate: day.describe('Primeira data a partir da qual vale, AAAA-MM-DD'),
      endDate: day.optional().describe('Última data, AAAA-MM-DD'),
      autoConfirm: z.boolean().optional().describe('Confirma sozinha na data.'),
      amountTolerancePct: tolerancePct.optional(),
      dayTolerance: toleranceDays.optional(),
      merchantId: id.optional().describe('Id do estabelecimento.'),
      clientRequestId: operationKey,
    }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        const input = defined({
          kind: args.kind,
          name: args.name,
          amount: args.amountCents,
          accountId: await accountId(deps, ctx.userId, args.account),
          toAccountId: args.toAccount
            ? await accountId(deps, ctx.userId, args.toAccount)
            : undefined,
          categoryId: args.category ? await categoryId(deps, ctx.userId, args.category) : undefined,
          loanId: args.debt ? await debtId(deps, ctx.userId, args.debt) : undefined,
          dayOfMonth: args.dayOfMonth,
          rrule: args.rrule,
          dtstart: args.startDate,
          until: args.endDate,
          autoConfirm: args.autoConfirm,
          amountTolerancePct: args.amountTolerancePct,
          dayTolerance: args.dayTolerance,
          merchantId: args.merchantId,
        })
        const { value: result, tag } = await once(
          deps.runOnce,
          ctx.userId,
          'criar_recorrencia',
          args.clientRequestId,
          () => deps.createSeries(ctx.userId, input),
        )
        return {
          ...tag,
          recorrencia: seriesOut(result.series, await names(deps, ctx.userId)),
          previstosCriados: result.materialized.created,
        }
      }),
  }),
  defineTool({
    name: 'atualizar_recorrencia',
    title: 'Alterar recorrência',
    description:
      'Altera uma recorrência (id de listar_recorrencias) e refaz os previstos futuros ainda não confirmados. Envie só o que muda; null limpa. Para desativar use desativar_recorrencia.',
    write: true,
    schema: z.object({
      id,
      name: z.string().trim().min(1).max(255).optional(),
      amountCents: positiveCents.optional(),
      account: accountName.optional(),
      toAccount: accountName.nullable().optional(),
      category: categoryName.nullable().optional(),
      dayOfMonth: z.union([z.number().int().min(1).max(31), z.literal('LAST')]).optional(),
      rrule: z.string().min(1).max(500).optional(),
      startDate: day.optional(),
      endDate: day.nullable().optional(),
      autoConfirm: z.boolean().optional(),
      amountTolerancePct: tolerancePct.optional(),
      dayTolerance: toleranceDays.optional(),
      merchantId: id.nullable().optional().describe('null remove.'),
      reactivate: z.literal(true).optional().describe('true: reativa uma desativada.'),
    }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        const account = (name: string) => accountId(deps, ctx.userId, name)
        const result = await deps.updateSeries(
          ctx.userId,
          args.id,
          defined({
            name: args.name,
            amount: args.amountCents,
            accountId: args.account ? await account(args.account) : undefined,
            toAccountId: await optionalRef(args.toAccount, account),
            categoryId: await optionalRef(args.category, (n) => categoryId(deps, ctx.userId, n)),
            dayOfMonth: args.dayOfMonth,
            rrule: args.rrule,
            dtstart: args.startDate,
            until: args.endDate,
            autoConfirm: args.autoConfirm,
            amountTolerancePct: args.amountTolerancePct,
            dayTolerance: args.dayTolerance,
            merchantId: args.merchantId,
            isActive: args.reactivate,
          }),
        )
        return {
          recorrencia: seriesOut(result.series, await names(deps, ctx.userId)),
          previstos: {
            criados: result.materialized.created,
            atualizados: result.materialized.updated,
            removidos: result.materialized.removed,
          },
        }
      }),
  }),
  defineTool({
    name: 'desativar_recorrencia',
    title: 'Desativar recorrência',
    description:
      'Desativa uma recorrência e APAGA os previstos futuros ainda não confirmados. O histórico e os atrasados ficam. Use só quando o dono pedir.',
    write: true,
    destructive: true,
    schema: z.object({ id }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        const { removed } = await deps.deactivateSeries(ctx.userId, args.id)
        return { ok: true, id: args.id, previstosRemovidos: removed }
      }),
  }),
  defineTool({
    name: 'executar_rotina_de_recorrencias',
    title: 'Executar rotina de recorrências',
    description:
      'Gera os previstos das recorrências ativas (próximos 90 dias) e confirma as que confirmam sozinhas, como o job diário. Repetir é seguro: nada é duplicado.',
    write: true,
    schema: z.object({}),
    run: (deps: PlanejamentoDeps, ctx) =>
      guard(async () => {
        const result = await deps.runDailyJob(ctx.userId)
        return {
          recorrencias: result.series,
          previstosCriados: result.created,
          confirmados: result.confirmed,
          atrasados: result.outstanding,
          falhas: result.failed,
        }
      }),
  }),
  defineTool({
    name: 'listar_previstos_pendentes',
    title: 'Previstos atrasados',
    description:
      'Previstos vencidos além da tolerância e ainda não confirmados (contas a pagar ou receber em atraso). O transactionId serve para confirmar_previsto. Os que ainda vão vencer aparecem em consultar_disponivel.',
    write: false,
    schema: z.object({}),
    run: (deps: PlanejamentoDeps, ctx) =>
      guard(async () => {
        const [items, name] = await Promise.all([
          deps.listOutstanding(ctx.userId, deps.today()),
          names(deps, ctx.userId),
        ])
        return {
          pendentes: items.map((item) => ({
            transactionId: item.transactionId,
            data: item.date,
            descricao: item.description,
            valor: reais(item.amount),
            conta: name.account(item.accountId),
            categoria: name.category(item.categoryId),
            recorrencia: item.seriesName,
            diasEmAtraso: item.daysOverdue,
          })),
        }
      }),
  }),
  defineTool({
    name: 'confirmar_previsto',
    title: 'Confirmar pagamento ou recebimento',
    description:
      'Marca um previsto como efetivado. Sem amountCents vale o valor previsto; sem date vale a data prevista, limitada a hoje.',
    write: true,
    schema: z.object({
      transactionId: id,
      amountCents: positiveCents.optional(),
      date: day.optional(),
    }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        const { transaction } = await deps.confirmPlanned(
          ctx.userId,
          defined({
            transactionId: args.transactionId,
            amount: args.amountCents,
            date: args.date,
          }),
        )
        return {
          ok: true,
          transactionId: transaction.id,
          descricao: transaction.description,
          data: toDay(transaction.date),
          valor: reais(transaction.amount),
          situacao: transaction.status,
        }
      }),
  }),

  // ---- metas ---------------------------------------------------------------------------
  defineTool({
    name: 'listar_metas',
    title: 'Listar metas',
    description:
      'Reservas, prioridades, quitações de dívida e desejos, com id, alvo, poupado e progresso. Valores em reais.',
    write: false,
    schema: z.object({
      kind: z.enum(GOAL_KINDS).optional(),
      includeArchived: z.boolean().optional(),
    }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        const [goals, name] = await Promise.all([
          deps.listGoals(ctx.userId, defined(args)),
          names(deps, ctx.userId),
        ])
        return { metas: goals.map((g) => goalOut(g, name)) }
      }),
  }),
  defineTool({
    name: 'criar_meta',
    title: 'Criar meta',
    description:
      'Cria uma meta. RESERVE: reserva. PRIORITY: fila de prioridades. WISH: desejo de compra. DEBT_PAYOFF: quitar uma dívida (informe debt e não informe targetCents). ' +
      RETRY_HINT,
    write: true,
    schema: z.object({
      kind: z.enum(GOAL_KINDS),
      name: z.string().trim().min(1).max(80),
      targetCents: positiveCents.optional(),
      targetDate: day.optional(),
      account: accountName.optional().describe('Conta onde o dinheiro fica (não pode ser cartão).'),
      debt: debtName.optional(),
      category: categoryName.optional(),
      notes: z.string().trim().max(500).optional(),
      clientRequestId: operationKey,
    }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        const input = defined({
          kind: args.kind,
          name: args.name,
          targetCents: args.targetCents,
          targetDate: args.targetDate ? toNoonUtc(args.targetDate) : undefined,
          accountId: args.account ? await accountId(deps, ctx.userId, args.account) : undefined,
          loanId: args.debt ? await debtId(deps, ctx.userId, args.debt) : undefined,
          categoryId: args.category ? await categoryId(deps, ctx.userId, args.category) : undefined,
          notes: args.notes,
        })
        const { value: goal, tag } = await once(
          deps.runOnce,
          ctx.userId,
          'criar_meta',
          args.clientRequestId,
          () => deps.createGoal(ctx.userId, input),
        )
        return { ...tag, ...(await goalResult(deps, ctx.userId, goal)) }
      }),
  }),
  defineTool({
    name: 'atualizar_meta',
    title: 'Alterar meta',
    description:
      'Altera uma meta (id de listar_metas). Envie só o que muda; null limpa. O tipo não muda. O valor poupado muda por aportar_na_meta.',
    write: true,
    schema: z.object({
      id,
      name: z.string().trim().min(1).max(80).optional(),
      targetCents: positiveCents.optional(),
      targetDate: day.nullable().optional(),
      account: accountName.nullable().optional(),
      debt: debtName.optional(),
      category: categoryName.nullable().optional(),
      notes: z.string().trim().max(500).nullable().optional(),
    }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        const goal = await deps.updateGoal(
          ctx.userId,
          args.id,
          defined({
            name: args.name,
            targetCents: args.targetCents,
            targetDate:
              typeof args.targetDate === 'string' ? toNoonUtc(args.targetDate) : args.targetDate,
            accountId: await optionalRef(args.account, (n) => accountId(deps, ctx.userId, n)),
            loanId: args.debt ? await debtId(deps, ctx.userId, args.debt) : undefined,
            categoryId: await optionalRef(args.category, (n) => categoryId(deps, ctx.userId, n)),
            notes: args.notes,
          }),
        )
        return goalResult(deps, ctx.userId, goal)
      }),
  }),
  defineTool({
    name: 'arquivar_meta',
    title: 'Arquivar meta',
    description: 'Tira a meta da lista sem apagar. Repetir não tem efeito.',
    write: true,
    schema: z.object({ id }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => goalResult(deps, ctx.userId, await deps.archiveGoal(ctx.userId, args.id))),
  }),
  defineTool({
    name: 'aportar_na_meta',
    title: 'Aporte ou retirada em meta',
    description:
      'Soma (positivo) ou retira (negativo) do valor poupado. Com fromAccount também cria a transferência real entre essa conta e a conta da meta; sem ele, só ajusta o poupado. ' +
      RETRY_HINT,
    write: true,
    schema: z.object({
      id,
      amountCents: z
        .number()
        .int()
        .min(-MAX_CENTS)
        .max(MAX_CENTS)
        .refine((v) => v !== 0, 'O valor não pode ser zero')
        .describe('Centavos; positivo = aporte, negativo = retirada.'),
      date: day.optional().describe('Padrão hoje; não pode ser futura.'),
      fromAccount: accountName
        .optional()
        .describe('A outra conta: origem no aporte, destino na retirada.'),
      clientRequestId: operationKey,
    }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        const input = defined({
          amountCents: args.amountCents,
          date: args.date ? toNoonUtc(args.date) : undefined,
          linkTransfer: args.fromAccount ? true : undefined,
          fromAccountId: args.fromAccount
            ? await accountId(deps, ctx.userId, args.fromAccount)
            : undefined,
        })
        const { value: result, tag } = await once(
          deps.runOnce,
          ctx.userId,
          'aportar_na_meta',
          args.clientRequestId,
          () => deps.addContribution(ctx.userId, args.id, input),
        )
        return {
          ...tag,
          ...(await goalResult(deps, ctx.userId, result.goal)),
          transferenciaCriada: result.transfer !== null,
          avisos: result.warnings.map((w) => w.code),
        }
      }),
  }),
  defineTool({
    name: 'reordenar_metas',
    title: 'Reordenar prioridades',
    description:
      'Define a ordem das metas PRIORITY. Envie os ids de TODAS as prioridades ativas, da mais para a menos importante.',
    write: true,
    schema: z.object({ orderedIds: z.array(id).min(1).max(200) }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        const goals = await deps.reorderPriorities(ctx.userId, args.orderedIds)
        const name = await names(deps, ctx.userId)
        return { metas: goals.map((g) => goalOut(g, name)) }
      }),
  }),
  defineTool({
    name: 'converter_desejo_em_compra',
    title: 'Desejo virou compra',
    description:
      'Lança a compra de uma meta WISH numa conta ou cartão (com parcelas) e a conclui. Repetir não lança de novo.',
    write: true,
    schema: z.object({
      id,
      account: accountName,
      amountCents: positiveCents.optional().describe('Padrão: o alvo da meta.'),
      date: day.optional().describe('Padrão hoje; não pode ser futura.'),
      installmentCount: z.number().int().min(1).max(24).optional().describe('Só no cartão.'),
      category: categoryName.optional().describe('Padrão: a categoria da meta.'),
    }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        const result = await deps.convertWishToPurchase(
          ctx.userId,
          args.id,
          defined({
            accountId: await accountId(deps, ctx.userId, args.account),
            amountCents: args.amountCents,
            date: args.date ? toNoonUtc(args.date) : undefined,
            installmentCount: args.installmentCount,
            categoryId: args.category
              ? await categoryId(deps, ctx.userId, args.category)
              : undefined,
          }),
        )
        return {
          ...(await goalResult(deps, ctx.userId, result.goal)),
          jaTinhaSidoComprado: result.alreadyPurchased,
          lancamentos: result.transactionIds,
        }
      }),
  }),

  // ---- orçamento -----------------------------------------------------------------------
  defineTool({
    name: 'consultar_orcamento',
    title: 'Orçamento do ciclo atual',
    description:
      'Flex do ciclo, gasto, linhas (com id), gasto por categoria do Flex, watchlist e limites. O gasto e o restante por linha só são calculados nas linhas FLEX com categoria; nas demais vêm null. limites tem um item por linha FLEX com categoria e valor, mais Lazer e outros (o que sobra do Flex); o de subcategoria fica dentroDe o limite da mãe, sem somar de novo. Valores em reais.',
    write: false,
    schema: z.object({}),
    run: (deps: PlanejamentoDeps, ctx) =>
      guard(async () => {
        const today = deps.today()
        const [cycle, flex, name] = await Promise.all([
          deps.getBudgetCycle(ctx.userId, today),
          deps.getFlex(ctx.userId, today),
          names(deps, ctx.userId),
        ])
        const categoryLabel = (ref: string | null) => name.category(ref) ?? 'Sem categoria'
        const spentCentsOf = (line: BudgetLineView) => {
          if (line.bucket !== 'FLEX' || line.categoryId === null) return null
          const found =
            flex.watch.find((w) => w.categoryId === line.categoryId) ??
            flex.byCategory.find((c) => c.categoryId === line.categoryId)
          return found?.spentCents ?? 0
        }
        const limits = limitsOut(flex.limits, categoryNamer(flex.categories))
        const limitOfLine = new Map(
          flex.limits.items.map((item, index) => [item.lineId, limits.itens[index]]),
        )
        const lineWithSpending = (line: BudgetLineView) => {
          const spent = spentCentsOf(line)
          const limit = limitOfLine.get(line.id)
          return {
            ...lineOut(line, name),
            gasto: spent === null ? null : reais(spent),
            // Linha com valor zero não é limite: o restante é o gasto com o sinal trocado.
            restante: limit?.restante ?? (spent === null ? null : reais(0 - spent)),
            dentroDe: limit?.dentroDe ?? null,
          }
        }
        return {
          ciclo: { inicio: cycle.cycle.start, fim: cycle.cycle.end, modo: cycle.mode },
          gravado: !cycle.isVirtual,
          herdadoDoCicloDe: cycle.inheritedFrom,
          flex: {
            valor: reais(flex.flexCents),
            gasto: reais(flex.spentCents),
            restante: reais(flex.remainingCents),
            colchao: reais(flex.cushionCents),
            ritmo: flex.pace,
            gastoIdealAteHoje: reais(flex.idealSpentTodayCents),
          },
          rendaEsperada:
            cycle.expectedIncomeCents === null ? null : reais(cycle.expectedIncomeCents),
          totais: totalsOut(cycle, flex.limits),
          linhas: cycle.lines.map(lineWithSpending),
          limites: limits,
          gastoFlexPorCategoria: flex.byCategory.map((c) => ({
            categoria: categoryLabel(c.categoryId),
            gasto: reais(c.spentCents),
          })),
          watchlist: flex.watch.map((w) => ({
            categoria: categoryLabel(w.categoryId),
            gasto: reais(w.spentCents),
            limite: reais(w.limitCents),
            percentual: w.pct,
            situacao: w.status,
          })),
          premissas: cycle.assumptions.map((a) => a.message),
        }
      }),
  }),
  defineTool({
    name: 'definir_flex',
    title: 'Definir o Flex do ciclo',
    description:
      'Grava o Flex, o colchão e/ou a renda esperada do ciclo ATUAL. Campo omitido não muda.',
    write: true,
    schema: z
      .object({
        flexCents: budgetCents.optional().describe('Flex do ciclo, em centavos.'),
        cushionCents: budgetCents.optional().describe('Colchão, em centavos.'),
        expectedIncomeCents: budgetCents
          .nullable()
          .optional()
          .describe('Renda esperada do ciclo, em centavos; null limpa.'),
      })
      .refine((v) => Object.keys(v).length > 0, 'Informe ao menos um campo'),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        const today = deps.today()
        const cycle = await deps.upsertBudgetCycle(ctx.userId, defined({ ...args, today }))
        // A gravação já aconteceu: falha nesta leitura não pode virar erro da escrita.
        const limits = await deps
          .getFlex(ctx.userId, today)
          .then((flex) => flex.limits)
          .catch(() => null)
        return {
          ciclo: { inicio: cycle.cycle.start, fim: cycle.cycle.end },
          flex: reais(cycle.flexCents),
          colchao: reais(cycle.cushionCents),
          rendaEsperada:
            cycle.expectedIncomeCents === null ? null : reais(cycle.expectedIncomeCents),
          totais: limits ? totalsOut(cycle, limits) : null,
        }
      }),
  }),
  defineTool({
    name: 'salvar_linha_de_orcamento',
    title: 'Criar ou alterar linha do orçamento',
    description:
      'Sem id cria uma linha no ciclo atual (bucket, label e plannedCents obrigatórios); com id (de consultar_orcamento) altera só o que for enviado. Cada categoria tem no máximo uma linha. Depois de alterar uma linha herdada os ids mudam: consulte de novo.',
    write: true,
    schema: z.object({
      id: z.string().min(1).max(80).optional(),
      bucket: z
        .enum(BUDGET_BUCKETS)
        .optional()
        .describe('FIXED: conta fixa. FLEX: gasto do dia a dia. NON_MONTHLY: despesa anual.'),
      label: createBudgetLineSchema.shape.label.optional(),
      category: categoryName.nullable().optional().describe('Categoria de despesa; null remove.'),
      plannedCents: budgetCents
        .optional()
        .describe('Centavos por ciclo; em NON_MONTHLY é o valor ANUAL.'),
    }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        const line = await deps.upsertBudgetLine(
          ctx.userId,
          defined({
            today: deps.today(),
            id: args.id,
            bucket: args.bucket,
            label: args.label,
            categoryId: await optionalRef(args.category, (n) => categoryId(deps, ctx.userId, n)),
            plannedCents: args.plannedCents,
          }),
        )
        return { linha: lineOut(line, await names(deps, ctx.userId)) }
      }),
  }),
  defineTool({
    name: 'remover_linha_de_orcamento',
    title: 'Remover linha do orçamento',
    description: 'Apaga uma linha do ciclo atual (id de consultar_orcamento).',
    write: true,
    destructive: true,
    schema: z.object({ id: z.string().min(1).max(80) }),
    run: (deps: PlanejamentoDeps, ctx, args) =>
      guard(async () => {
        await deps.removeBudgetLine(ctx.userId, args.id, deps.today())
        return { ok: true, id: args.id }
      }),
  }),
]
