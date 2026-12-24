/** Dependências reais das tools de importação (abre conexão ao importar). */
import {
  listImportHistory,
  listSavedCsvMappings,
  removeSavedCsvMapping,
  runUndoImport,
} from '@/server/modules/imports/service'

import type { ImportacaoDeps } from './importacao'

export function getImportacaoDeps(): ImportacaoDeps {
  return {
    listBatches: listImportHistory,
    undoBatch: runUndoImport,
    listCsvMappings: listSavedCsvMappings,
    removeCsvMapping: removeSavedCsvMapping,
  }
}
