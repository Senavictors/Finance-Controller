/** Tools ligadas ao Prisma real e aos serviços dos módulos (abre conexão ao importar). */
import { prisma } from '@/server/db'
import { getAccountsService } from '@/server/modules/accounts/service'
import { createPrismaCategoryRepository } from '@/server/modules/categories'
import { runImportEntries } from '@/server/modules/imports/service'
import { getLedgerService } from '@/server/modules/ledger/service'
import { getMerchantsService } from '@/server/modules/merchants/service'
import { getFinancialReport, listReportTxns } from '@/server/modules/reports/service'

import { getCartoesDeps } from './domains/cartoes-deps'
import { getConciliacaoDeps } from './domains/conciliacao-deps'
import { getConferenciaDeps } from './domains/conferencia-deps'
import { getImportacaoDeps } from './domains/importacao-deps'
import { getRevisaoDeps } from './domains/revisao-deps'
import { getRitualDeps } from './domains/ritual-deps'
import { getVisoesDeps } from './domains/visoes-deps'
import { getEstornosDeps } from './domains/estornos-deps'
import { getRecorrenciasDeps } from './domains/recorrencias-deps'
import { getTransporteDeps } from './domains/transporte-deps'
import { getContasDeps } from './domains/contas-deps'
import { getDividasRendaDeps } from './domains/dividas-renda-deps'
import { getPlanejamentoDeps } from './domains/planejamento-deps'
import { getRegrasDeps } from './domains/regras-deps'
import { getRelatoriosDeps } from './domains/relatorios-deps'
import { createLedgerMutations } from './ledger-mutations'
import type { DomainDeps, ToolDeps } from './registry'

let deps: ToolDeps | undefined

/** Monta as dependências de cada domínio só no primeiro uso. */
function lazyDomains(): DomainDeps {
  const cache: Partial<DomainDeps> = {}
  return {
    get contas() {
      return (cache.contas ??= getContasDeps())
    },
    get cartoes() {
      return (cache.cartoes ??= getCartoesDeps())
    },
    get planejamento() {
      return (cache.planejamento ??= getPlanejamentoDeps())
    },
    get dividasRenda() {
      return (cache.dividasRenda ??= getDividasRendaDeps())
    },
    get regras() {
      return (cache.regras ??= getRegrasDeps())
    },
    get conciliacao() {
      return (cache.conciliacao ??= getConciliacaoDeps())
    },
    get relatorios() {
      return (cache.relatorios ??= getRelatoriosDeps())
    },
    get conferencia() {
      return (cache.conferencia ??= getConferenciaDeps())
    },
    get importacao() {
      return (cache.importacao ??= getImportacaoDeps())
    },
    get revisao() {
      return (cache.revisao ??= getRevisaoDeps())
    },
    get ritual() {
      return (cache.ritual ??= getRitualDeps())
    },
    get visoes() {
      return (cache.visoes ??= getVisoesDeps())
    },
    get estornos() {
      return (cache.estornos ??= getEstornosDeps())
    },
    get recorrencias() {
      return (cache.recorrencias ??= getRecorrenciasDeps())
    },
    get transporte() {
      return (cache.transporte ??= getTransporteDeps())
    },
  }
}

const mutations = () =>
  createLedgerMutations(getLedgerService(), (userId, merchantId) =>
    getMerchantsService().refreshMerchantMemory(userId, merchantId),
  )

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
    updateTxn: (userId, id, patch) => mutations().update(userId, id, patch),
    deleteTxn: (userId, id) => mutations().remove(userId, id),
    dominios: lazyDomains(),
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
