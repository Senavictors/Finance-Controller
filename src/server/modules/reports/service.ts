/**
 * Relatórios ligados ao Prisma real. É o que telas e tools consomem (ADR-025): a mesma função
 * alimenta o app e o conector do Claude.
 */
import { prisma } from '@/server/db'

import { analyze } from './domain/analyze'
import type { FinancialReport, ReportTxn } from './domain/types'
import { createPrismaReportReader } from './infra/prisma-report-reader'

const reader = createPrismaReportReader(prisma)

export interface ReportPeriod {
  from: string
  to: string
}

export async function getFinancialReport(
  userId: string,
  period: ReportPeriod,
): Promise<FinancialReport> {
  const txns = await reader.listTxns(userId, period.from, period.to)
  return analyze(txns, period)
}

export function listReportTxns(userId: string, period: ReportPeriod): Promise<ReportTxn[]> {
  return reader.listTxns(userId, period.from, period.to)
}

export function getTxnDateRange(userId: string) {
  return reader.dateRange(userId)
}
