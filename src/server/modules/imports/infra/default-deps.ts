import { randomUUID } from 'node:crypto'

import { prisma } from '@/server/db'
import { getAccountsService } from '@/server/modules/accounts/service'
import { PrismaCardsRepository } from '@/server/modules/cards/infra/prisma-cards-repository'
import { getCardsService } from '@/server/modules/cards/service'
import { createCategory, createPrismaCategoryRepository } from '@/server/modules/categories'
import { getLedgerService } from '@/server/modules/ledger/service'
import type { MatchingDeps } from '@/server/modules/matching'
import { getRulesService } from '@/server/modules/rules/service'
import { getIncomeService } from '@/server/modules/income/infra/income-service'
import { loadOwnerIdentifiers } from '@/server/modules/owner-identifiers/infra/service'

import { matchIncomingTransaction } from '@/server/modules/recurring'
import { getRecurringDeps } from '@/server/modules/recurring/infra/default-deps'

import type {
  FileImportDeps,
  ImportCategoryRef,
  ImportDeps,
  UndoImportDeps,
} from '../application/ports'
import { pdfReader } from './pdf-reader'
import { createPrismaImportBatchRepository } from './prisma-import-batch-repository'
import {
  createPrismaImportHistoryRepository,
  createPrismaImportMappingRepository,
  createPrismaPreviousImport,
} from './prisma-import-history-repository'

let deps: ImportDeps | undefined

function toCategoryRef(category: {
  id: string
  key: string
  name: string
  type: 'INCOME' | 'EXPENSE'
  parentId: string | null
}): ImportCategoryRef {
  return {
    id: category.id,
    key: category.key,
    name: category.name,
    type: category.type,
    parentId: category.parentId,
  }
}

/** As mesmas ligações da conciliação manual (`tools/domains/conciliacao-deps`). */
function getConciliationDeps(): MatchingDeps {
  const ledger = getLedgerService()
  return {
    ledger,
    cards: {
      ledger,
      repo: new PrismaCardsRepository(prisma),
      clock: () => new Date(),
      uuid: () => randomUUID(),
    },
    listStatements: (userId, accountId) => getCardsService().listStatements({ userId }, accountId),
    hasDependents: (ids, tx) => getRecurringDeps().repo.hasDependents(ids, tx),
  }
}

/**
 * Dependências ligadas ao Prisma real, ao ledger e aos serviços de contas e categorias (abre
 * conexão ao importar `@/server/db`). Usadas pelo script de carga e pela tool do MCP.
 */
export function getImportDeps(): ImportDeps {
  if (deps) return deps
  const categories = createPrismaCategoryRepository(prisma)
  deps = {
    ledger: getLedgerService(),
    conciliation: getConciliationDeps(),
    reconciledUntil: (userId, accountIds) =>
      getLedgerService().getReconciledUntilByAccount({ userId }, accountIds),
    createRefund: (userId, input) => getCardsService().createImportedRefund({ userId }, input),
    matchPlanned: (userId, id) => matchIncomingTransaction(userId, id, getRecurringDeps()),
    rules: getRulesService(),
    ownerIdentifiers: loadOwnerIdentifiers,
    async businessAccountIds(userId) {
      const profile = await getIncomeService().getMeiProfile({ userId })
      return profile?.businessAccountId ? [profile.businessAccountId] : []
    },
    batches: createPrismaImportBatchRepository(prisma),
    accounts: {
      async list(userId) {
        const { accounts } = await getAccountsService().listAccounts(userId, {
          includeArchived: true,
        })
        return accounts.map((account) => ({
          id: account.id,
          name: account.name,
          isArchived: account.isArchived,
          type: account.type,
          issuerKey: account.issuerKey,
        }))
      },
      async create(userId, input) {
        const { account } = await getAccountsService().createAccount(userId, {
          name: input.name,
          type: input.type,
          issuerKey: input.issuerKey ?? null,
          creditLimit: input.creditLimit ?? null,
          closingDay: input.closingDay ?? null,
          dueDay: input.dueDay ?? null,
        })
        return { id: account.id, name: account.name, isArchived: account.isArchived }
      },
    },
    categories: {
      async list(userId) {
        const rows = await categories.listByUser(userId)
        return rows.filter((row) => !row.isArchived).map(toCategoryRef)
      },
      async create(userId, input) {
        const node = await createCategory(
          userId,
          {
            name: input.name,
            type: input.type,
            parentId: input.parentId,
            nature: input.nature ?? null,
            icon: input.icon,
            colorKey: input.colorKey,
          },
          { categories },
        )
        return toCategoryRef(node)
      },
    },
  }
  return deps
}

/** Dependências da importação de arquivo (tela Importar): as do lote mais a leitura de PDF. */
export function getFileImportDeps(): FileImportDeps {
  return {
    ...getImportDeps(),
    pdf: pdfReader,
    mappings: getImportMappings(),
    findPreviousImport: createPrismaPreviousImport(prisma),
  }
}

export function getImportMappings() {
  return createPrismaImportMappingRepository(prisma)
}

export function getUndoImportDeps(): UndoImportDeps {
  return {
    ledger: getLedgerService(),
    history: createPrismaImportHistoryRepository(prisma, createPrismaImportBatchRepository(prisma)),
    // Listar as faturas sincroniza o cache delas a partir do ledger.
    refreshCard: async (userId, cardAccountId) => {
      await getCardsService().listStatements({ userId }, cardAccountId)
    },
  }
}
