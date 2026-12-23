/** Tools ligadas ao Prisma real e aos serviços dos módulos (abre conexão ao importar). */
import { prisma } from '@/server/db'
import { getAccountsService } from '@/server/modules/accounts/service'
import { createPrismaCategoryRepository } from '@/server/modules/categories'
import { runImportEntries } from '@/server/modules/imports/service'
import { getLedgerService } from '@/server/modules/ledger/service'
import { getFinancialReport, listReportTxns } from '@/server/modules/reports/service'

import type { ToolDeps } from './registry'

let deps: ToolDeps | undefined

export function getToolDeps(): ToolDeps {
  if (deps) return deps
  const categories = createPrismaCategoryRepository(prisma)
  deps = {
    getReport: getFinancialReport,
    listTxns: listReportTxns,
    async listAccounts(userId) {
      const { accounts } = await getAccountsService().listAccounts(userId)
      return accounts.map((account) => ({
        name: account.name,
        type: account.type,
        balance: account.balance.current,
      }))
    },
    async listCategories(userId) {
      const rows = (await categories.listByUser(userId)).filter((row) => !row.isArchived)
      const byId = new Map(rows.map((row) => [row.id, row]))
      return rows.map((row) => ({
        id: row.id,
        key: row.key,
        name: row.name,
        type: row.type,
        parent: row.parentId ? (byId.get(row.parentId)?.name ?? null) : null,
      }))
    },
    importEntries: runImportEntries,
    async updateTxn(userId, id, patch) {
      await getLedgerService().updateTransaction({ userId }, id, patch)
    },
    async deleteTxn(userId, id) {
      await getLedgerService().deleteTransaction({ userId }, id)
    },
  }
  return deps
}

/** O token do MCP é um segredo único do dono: o usuário é o único cadastrado (ADR-027). */
export async function resolveOwnerId(): Promise<string | null> {
  const owner = await prisma.user.findFirst({ select: { id: true }, orderBy: { createdAt: 'asc' } })
  return owner?.id ?? null
}

export function isMcpWriteEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.MCP_WRITE_ENABLED === 'true'
}
