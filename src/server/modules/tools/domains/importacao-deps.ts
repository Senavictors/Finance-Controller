/** Dependências reais das tools de importação (abre conexão ao importar). */
import { getAccountsService } from '@/server/modules/accounts/service'
import {
  runImportFile,
  listImportHistory,
  listSavedCsvMappings,
  removeSavedCsvMapping,
  runUndoImport,
} from '@/server/modules/imports/service'

import { loadOwnerIdentifiers } from '@/server/modules/owner-identifiers/infra/service'

import type { ImportacaoDeps } from './importacao'

export function getImportacaoDeps(): ImportacaoDeps {
  return {
    async listAccounts(userId) {
      const { accounts } = await getAccountsService().listAccounts(userId)
      return accounts.map(({ id, name }) => ({ id, name }))
    },
    importFile: runImportFile,
    listBatches: listImportHistory,
    undoBatch: runUndoImport,
    listCsvMappings: listSavedCsvMappings,
    removeCsvMapping: removeSavedCsvMapping,
    ownerIdentifiers: loadOwnerIdentifiers,
  }
}
