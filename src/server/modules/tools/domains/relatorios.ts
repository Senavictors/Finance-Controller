/**
 * Tools de leitura dos relatórios: fluxo de caixa, Must/Need/Want e juros pagos (FC2-F6-03,
 * ADR-025/033). Só formatam: as regras moram em `reports/domain`.
 */
import { z } from 'zod'

import { buildCashflow } from '@/server/modules/reports/domain/cashflow'
import {
  buildInterestReport,
  type PaidInstallmentInterest,
} from '@/server/modules/reports/domain/interest-paid'
import { buildNatureSplit } from '@/server/modules/reports/domain/nature-split'
import type { ReportTxn } from '@/server/modules/reports/domain/types'

import { ToolError, dateString, defineTool, reais } from '../kit'
import type { DomainTool } from '../kit'

export interface RelatoriosDeps {
  listReportTxns(userId: string, period: { from: string; to: string }): Promise<ReportTxn[]>
  listPaidInstallmentInterest(userId: string): Promise<PaidInstallmentInterest[]>
}

const schema = z.object({ from: dateString, to: dateString })

function assertOrder({ from, to }: z.infer<typeof schema>) {
  if (from > to) throw new ToolError('A data inicial (from) não pode ser depois da final (to).')
}

/** Período imediatamente anterior: meses cheios se o pedido for de meses cheios, senão em dias. */
export function previousPeriod({ from, to }: { from: string; to: string }) {
  const utc = (day: string) => new Date(`${day}T12:00:00.000Z`)
  const iso = (date: Date) => date.toISOString().slice(0, 10)
  const DAY = 86_400_000
  const end = utc(from).getTime() - DAY
  const after = utc(to).getTime() + DAY
  if (from.endsWith('-01') && new Date(after).getUTCDate() === 1) {
    const start = utc(from)
    const months =
      (new Date(after).getUTCFullYear() - start.getUTCFullYear()) * 12 +
      new Date(after).getUTCMonth() -
      start.getUTCMonth()
    start.setUTCMonth(start.getUTCMonth() - months)
    return { from: iso(start), to: iso(new Date(end)) }
  }
  const length = utc(to).getTime() - utc(from).getTime()
  return { from: iso(new Date(end - length)), to: iso(new Date(end)) }
}

export const RELATORIOS_TOOLS: DomainTool<RelatoriosDeps>[] = [
  defineTool<RelatoriosDeps, typeof schema>({
    name: 'relatorio_fluxo_de_caixa',
    title: 'Fluxo de caixa',
    description:
      'Entradas, saídas, resultado e acumulado mês a mês, em reais. entradas é o dinheiro que entrou; renda é ele sem estornosEReembolsos, que não são renda. Visão de caixa: só o efetivado em contas de dinheiro; compra no cartão pesa quando a fatura é paga; transferências entre contas próprias não entram. O acumulado soma os resultados do período, não é o saldo das contas.',
    write: false,
    schema,
    async run(deps, ctx, args) {
      assertOrder(args)
      const report = buildCashflow(await deps.listReportTxns(ctx.userId, args), args)
      return {
        periodo: args,
        entradas: reais(report.totals.inflow),
        renda: reais(report.totals.inflow - report.totals.refunds),
        estornosEReembolsos: reais(report.totals.refunds),
        saidas: reais(report.totals.outflow),
        resultado: reais(report.totals.net),
        meses: report.months.map((month) => ({
          mes: month.month,
          entradas: reais(month.inflow),
          renda: reais(month.inflow - month.refunds),
          estornosEReembolsos: reais(month.refunds),
          saidas: reais(month.outflow),
          resultado: reais(month.net),
          acumulado: reais(month.cumulative),
        })),
      }
    },
  }),
  defineTool<RelatoriosDeps, typeof schema>({
    name: 'relatorio_must_need_want',
    title: 'Obrigatório, necessário e desejo',
    description:
      'Consumo do período pela natureza da categoria, em reais e percentual. Visão de consumo: compras pela data (inclusive no cartão, parcela a parcela), estornos abatidos; juros, tarifas, transferências e pagamento de fatura ficam de fora.',
    write: false,
    schema,
    async run(deps, ctx, args) {
      assertOrder(args)
      const split = buildNatureSplit(await deps.listReportTxns(ctx.userId, args), args)
      return {
        periodo: args,
        total: reais(split.total),
        naturezas: split.parts.map((part) => ({
          natureza: part.name,
          valor: reais(part.total),
          percentual: Math.round(part.share * 1000) / 10,
          lancamentos: part.count,
        })),
      }
    },
  }),
  defineTool<RelatoriosDeps, typeof schema>({
    name: 'relatorio_juros_pagos',
    title: 'Juros e encargos pagos',
    description:
      'Juros, IOF, tarifas, anuidade, multas e juros embutidos em parcelas pagas, por origem e por mês, em reais, com a variação contra o período anterior de mesmo tamanho (null se ele não teve nada).',
    write: false,
    schema,
    async run(deps, ctx, args) {
      assertOrder(args)
      const previous = previousPeriod(args)
      const [txns, installments] = await Promise.all([
        deps.listReportTxns(ctx.userId, { from: previous.from, to: args.to }),
        deps.listPaidInstallmentInterest(ctx.userId),
      ])
      const report = buildInterestReport(txns, installments, args, previous)
      return {
        periodo: args,
        total: reais(report.total),
        periodoAnterior: { ...previous, total: reais(report.previousTotal) },
        variacaoPercentual: report.deltaPct,
        porOrigem: report.byOrigin.map((origin) => ({
          origem: origin.name,
          valor: reais(origin.total),
        })),
        porMes: report.byMonth.map((month) => ({ mes: month.month, valor: reais(month.total) })),
      }
    },
  }),
]
