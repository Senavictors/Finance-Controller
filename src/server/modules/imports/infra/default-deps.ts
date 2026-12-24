import { prisma } from '@/server/db'
import { getAccountsService } from '@/server/modules/accounts/service'
import { createCategory, createPrismaCategoryRepository } from '@/server/modules/categories'
import { getLedgerService } from '@/server/modules/ledger/service'

import type {
  FileImportDeps,
  ImportCategoryRef,
  ImportDeps,
  PdfReaderPort,
} from '../application/ports'
import { FileImportError } from '../domain/file/types'
import { createPrismaImportBatchRepository } from './prisma-import-batch-repository'

let deps: ImportDeps | undefined

/** Leitura de PDF ainda não ligada: os parsers chegam na FC2-F4-02. */
const pdfReader: PdfReaderPort = {
  async read() {
    throw new FileImportError(
      'FORMAT_NOT_RECOGNIZED',
      'Ainda não lemos PDF. Exporte o extrato em OFX ou CSV no site do banco.',
    )
  },
}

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

/**
 * Dependências ligadas ao Prisma real, ao ledger e aos serviços de contas e categorias (abre
 * conexão ao importar `@/server/db`). Usadas pelo script de carga e pela tool do MCP.
 */
export function getImportDeps(): ImportDeps {
  if (deps) return deps
  const categories = createPrismaCategoryRepository(prisma)
  deps = {
    ledger: getLedgerService(),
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
  return { ...getImportDeps(), pdf: pdfReader }
}
