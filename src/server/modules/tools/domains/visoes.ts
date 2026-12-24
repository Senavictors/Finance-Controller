/**
 * Tools de leitura que completam o que as telas mostram: análise detalhada, categorias do período,
 * visão do Planejar e categorias cadastradas (FC2-EX-14, ADR-025). Só formatam: as regras moram
 * em `reports/domain`, `budget` e `categories`.
 */
import { z } from 'zod'

import type { PlanView } from '@/server/modules/budget'
import type { CategoryNode, CategoryRecord } from '@/server/modules/categories'
import { buildCategoryTree } from '@/server/modules/categories/domain/category-rules'
import { buildCategoryBreakdown } from '@/server/modules/reports/domain/by-category'
import type {
  FinancialReport,
  MerchantTotal,
  NamedTotal,
  ReportTxn,
} from '@/server/modules/reports/domain/types'

import { ToolError, dateString, defineTool, reais } from '../kit'
import type { DomainTool } from '../kit'
import { previousPeriod } from './relatorios'

export interface VisoesDeps {
  /** Dia de hoje (AAAA-MM-DD) no fuso de negócio. */
  today(): string
  getReport(userId: string, period: { from: string; to: string }): Promise<FinancialReport>
  listReportTxns(userId: string, period: { from: string; to: string }): Promise<ReportTxn[]>
  getPlan(userId: string, today: string): Promise<PlanView>
  listCategories(userId: string): Promise<CategoryRecord[]>
}

const periodSchema = z.object({
  from: dateString.describe('Primeiro dia do período, AAAA-MM-DD'),
  to: dateString.describe('Último dia do período, AAAA-MM-DD'),
})

function assertOrder({ from, to }: z.infer<typeof periodSchema>) {
  if (from > to) throw new ToolError('A data inicial (from) não pode ser depois da final (to).')
}

const percent = (fraction: number) => Math.round(fraction * 1000) / 10
const money = (cents: number | null) => (cents === null ? null : reais(cents))

const namedOut = (item: NamedTotal) => ({
  chave: item.key,
  nome: item.name,
  total: reais(item.total),
  percentual: percent(item.share),
  lancamentos: item.count,
})

const merchantOut = (item: MerchantTotal) => ({
  nome: item.name,
  total: reais(item.total),
  vezes: item.count,
  media: reais(item.average),
  categoria: item.category,
})

function analysisOut(report: FinancialReport) {
  const { totals } = report
  const activeMonths = Math.max(1, report.byMonth.filter((point) => point.count > 0).length)
  return {
    periodo: report.period,
    mesesComMovimento: activeMonths,
    rendaMediaMensal: reais(totals.averageMonthlyIncome),
    gastoMedioMensal: reais(totals.averageMonthlyExpense),
    mesTipicoDeGasto: reais(totals.typicalMonthlyExpense),
    estornosAbatidos: reais(totals.refunds),
    maioresEstabelecimentos: report.topMerchants.map(merchantOut),
    gastosFormiga: report.frequentSmall.map(merchantOut),
    porFormaDePagamento: report.byMethod.map(namedOut),
    porDiaDaSemana: report.byWeekday.map(namedOut),
    porNatureza: report.byNature.map(namedOut),
    porConta: report.byAccount.map(namedOut),
    rendaPorFonte: report.incomeBySource.map(namedOut),
    categorias: report.byCategory.map((slice) => ({
      id: slice.id,
      chave: slice.key,
      categoria: slice.name,
      natureza: slice.nature,
      total: reais(slice.total),
      percentual: percent(slice.share),
      lancamentos: slice.count,
      mediaMensal: reais(Math.round(slice.total / activeMonths)),
      porMes: report.months.map((month, index) => ({
        mes: month,
        total: reais(slice.monthly[index] ?? 0),
      })),
      subcategorias: slice.children.map((child) => ({
        chave: child.key,
        nome: child.name,
        total: reais(child.total),
        lancamentos: child.count,
      })),
    })),
    diagnostico: report.insights.map((insight) => ({
      gravidade: insight.tone,
      titulo: insight.title,
      detalhe: insight.detail,
      acao: insight.action,
      valor: money(insight.amount),
    })),
  }
}

function planOut(plan: PlanView) {
  const { cycle, flex, allocation, livingCost, mei } = plan
  return {
    hoje: plan.today,
    ciclo: {
      inicio: cycle.start,
      fim: cycle.end,
      dia: cycle.dayIndex,
      dias: cycle.daysInCycle,
      diasRestantes: cycle.daysRemaining,
    },
    custoDeVida: {
      porMes: reais(livingCost.monthlyCents),
      porDia: reais(livingCost.perDayCents),
      mesesCobertosPelaReserva:
        livingCost.monthsCovered === null ? null : Math.round(livingCost.monthsCovered * 10) / 10,
    },
    renda: {
      configurada: plan.income.configured,
      total: reais(plan.income.totalCents),
      pagamentos: plan.income.events.map((event) => ({
        regra: event.ruleName,
        data: event.paymentDate,
        base: reais(event.baseCents),
        diasPresenciais: event.presentialDays,
        porDiaPresencial: reais(event.perDayCents),
        adicional: reais(event.additionalCents),
        total: reais(event.totalCents),
        recebido: event.received,
      })),
    },
    das: plan.das ? { valor: reais(plan.das.amountCents), vencimento: plan.das.dueDate } : null,
    tetoMei: mei
      ? {
          ano: mei.year,
          acumulado: reais(mei.accumulatedCents),
          teto: reais(mei.ceilingCents),
          percentual: mei.pct,
          aviso: mei.message,
        }
      : null,
    alocacaoDaRenda: allocation
      ? {
          partes: allocation.segments.map((segment) => ({
            parte: segment.key,
            valor: reais(segment.cents),
            percentual: segment.pct,
          })),
          sobra: reais(allocation.reserveCents),
          estourou: allocation.overflow,
          faltaParaFechar: reais(allocation.shortfallCents),
        }
      : null,
    contasFixasNoCiclo: reais(plan.fixedCents),
    recorrencias: plan.series.map((item) => ({
      id: item.id,
      nome: item.name,
      tipo: item.kind,
      valor: reais(item.amountCents),
      proximaData: item.nextDate,
      conta: item.accountName,
    })),
    atrasados: plan.outstanding.map((item) => ({
      id: item.id,
      nome: item.name,
      valor: reais(item.amountCents),
      data: item.date,
      diasDeAtraso: item.daysOverdue,
      sentido: item.isIncome ? 'entrada' : 'saída',
    })),
    dividas: {
      saldoDevedor: reais(plan.debts.totalOutstandingCents),
      jurosPorMes: reais(plan.debts.totalMonthlyCostCents),
      itens: plan.debts.items.map((debt) => ({
        id: debt.id,
        nome: debt.name,
        tipo: debt.kind,
        taxaMensal: debt.monthlyRate,
        saldoDevedor: reais(debt.outstandingCents),
        jurosPorMes: reais(debt.monthlyCostCents),
        parcelasNoCiclo: reais(debt.cycleInstallmentCents),
        previsaoDeQuitacao: debt.payoffDate,
        parcelasVencidas: debt.overdueCount,
        valorVencido: reais(debt.overdueCents),
      })),
    },
    flex: flex
      ? {
          gravado: !flex.isVirtual,
          herdadoDoCicloDe: flex.inheritedFrom,
          valor: reais(flex.flexCents),
          gasto: reais(flex.spentCents),
          restante: reais(flex.remainingCents),
          colchao: reais(flex.cushionCents),
          ritmo: flex.pace,
          gastoIdealAteHoje: reais(flex.idealSpentTodayCents),
          sugestao: flex.suggestion
            ? {
                valor: reais(flex.suggestion.flexCents),
                cabeNaRenda: reais(flex.suggestion.capacityCents),
                obrigacoes: reais(flex.suggestion.obligationsCents),
                faltaNaRenda: reais(flex.suggestion.shortfallCents),
                base: flex.suggestion.basis,
                ciclosConsiderados: flex.suggestion.cyclesUsed,
              }
            : null,
          porCategoria: flex.categories.map((category) => ({
            categoriaId: category.categoryId,
            categoria: category.name,
            gasto: reais(category.spentCents),
            planejado: money(category.plannedCents),
            percentualDoFlex: category.pctOfFlex,
            situacao: category.status,
          })),
          vigiadas: flex.watchlists.map((watch) => ({
            categoriaId: watch.categoryId,
            categoria: watch.name,
            gasto: reais(watch.spentCents),
            limite: reais(watch.limitCents),
            percentual: watch.pct,
            situacao: watch.status,
          })),
        }
      : null,
    metas: plan.goals.map((goal) => ({
      id: goal.id,
      nome: goal.name,
      tipo: goal.kind,
      situacao: goal.status,
      alvo: reais(goal.targetCents),
      poupado: reais(goal.savedCents),
      percentual: goal.progress.percent,
      falta: reais(goal.progress.remainingCents),
      necessarioPorMes: money(goal.progress.monthlyNeededCents),
      prazo: goal.targetDate,
      previsao: goal.progress.etaDate,
    })),
    fontesIndisponiveis: plan.unavailable,
  }
}

function flatten(nodes: CategoryNode[], parent: CategoryNode | null): unknown[] {
  return nodes.flatMap((node) => [
    {
      id: node.id,
      chave: node.key,
      nome: node.name,
      tipo: node.type,
      paiId: parent?.id ?? null,
      pai: parent?.name ?? null,
      natureza: node.nature,
      naturezaEfetiva: node.effectiveNature,
      icone: node.icon,
      cor: node.colorKey,
      ordem: node.sortOrder,
      arquivada: node.isArchived,
      padraoDoSistema: node.isSystem,
    },
    ...flatten(node.children, node),
  ])
}

export const VISOES_TOOLS: DomainTool<VisoesDeps>[] = [
  defineTool<VisoesDeps, typeof periodSchema>({
    name: 'analise_detalhada',
    title: 'Análise detalhada do período',
    description:
      'Use para detalhar onde o dinheiro vai, além do resumo_financeiro: renda média e mês típico, maiores estabelecimentos, gastos formiga, forma de pagamento, dia da semana, natureza, participação por conta e fonte de renda, categorias com subcategorias e série mensal, e o diagnóstico. Valores em reais; percentuais de 0 a 100.',
    write: false,
    schema: periodSchema,
    async run(deps, ctx, args) {
      assertOrder(args)
      return analysisOut(await deps.getReport(ctx.userId, args))
    },
  }),
  defineTool<VisoesDeps, typeof periodSchema>({
    name: 'relatorio_por_categoria',
    title: 'Gasto por categoria contra o período anterior',
    description:
      'Use para comparar o consumo por categoria com o período imediatamente anterior de mesmo tamanho. Visão de consumo (compras pela data, estornos abatidos; juros, tarifas e transferências fora): as 9 maiores categorias, "Outros" e "Sem categoria". Valores em reais; variação null sem base de comparação.',
    write: false,
    schema: periodSchema,
    async run(deps, ctx, args) {
      assertOrder(args)
      const previous = previousPeriod(args)
      const txns = await deps.listReportTxns(ctx.userId, { from: previous.from, to: args.to })
      const breakdown = buildCategoryBreakdown(txns, args, previous)
      return {
        periodo: args,
        total: reais(breakdown.total),
        periodoAnterior: { ...previous, total: reais(breakdown.previousTotal) },
        variacaoPercentual: breakdown.deltaPct,
        categorias: breakdown.lines.map((line) => ({
          chave: line.key,
          categoria: line.name,
          total: reais(line.total),
          totalAnterior: reais(line.previous),
          variacaoPercentual: line.deltaPct,
          percentual: percent(line.share),
        })),
      }
    },
  }),
  defineTool({
    name: 'consultar_plano',
    title: 'Visão completa do Planejar',
    description:
      'Use para ver a tela Planejar inteira no ciclo atual: custo de vida por mês e por dia, meses cobertos pela reserva, renda prevista, DAS e teto do MEI, alocação da renda (e quanto falta se estourar), contas fixas, atrasados, dívidas com parcelas do ciclo, Flex com sugestão e metas. As linhas do orçamento (com id) vêm de consultar_orcamento. fontesIndisponiveis lista o que não carregou. Valores em reais.',
    write: false,
    schema: z.object({}),
    async run(deps: VisoesDeps, ctx) {
      return planOut(await deps.getPlan(ctx.userId, deps.today()))
    },
  }),
  defineTool({
    name: 'listar_categorias',
    title: 'Categorias cadastradas',
    description:
      'Use para ver ou escolher categorias com todos os detalhes: id, chave, nome, tipo, categoria pai, natureza (MUST, NEED, WANT), ícone, cor e ordem. Arquivadas só com includeArchived.',
    write: false,
    schema: z.object({ includeArchived: z.boolean().optional() }),
    async run(deps: VisoesDeps, ctx, args) {
      const tree = buildCategoryTree(await deps.listCategories(ctx.userId), {
        includeArchived: args.includeArchived ?? false,
      })
      const categorias = flatten(tree, null)
      return { total: categorias.length, categorias }
    },
  }),
]
