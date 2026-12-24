/**
 * Importação ligada ao Prisma real. Separado de `./index` para que testes com dependências em
 * memória não carreguem o cliente do banco.
 */
import { importEntries, type ImportEntriesInput } from './application/import-entries'
import { importFile, type ImportFileInput } from './application/import-file'
import { listCsvMappings, removeCsvMapping } from './application/csv-mappings'
import type { ImportBatchSummary } from './application/ports'
import { listImportBatches, undoImportBatch } from './application/undo-batch'
import {
  getFileImportDeps,
  getImportDeps,
  getImportMappings,
  getUndoImportDeps,
} from './infra/default-deps'

export type ImportHistoryItem = ImportBatchSummary

export function runImportEntries(userId: string, input: ImportEntriesInput) {
  return importEntries(getImportDeps(), { userId }, input)
}

/** Importa um arquivo de extrato ou fatura para a conta escolhida (tela Mais > Importar). */
export function runImportFile(userId: string, input: ImportFileInput) {
  return importFile(getFileImportDeps(), { userId }, input)
}

/** Lotes mais recentes, para o histórico da tela Importar. */
export function listImportHistory(userId: string, limit = 10): Promise<ImportHistoryItem[]> {
  return listImportBatches(getUndoImportDeps(), userId, limit)
}

/** Desfaz um lote (ou só mostra a prévia, com `dryRun`). */
export function runUndoImport(userId: string, input: { batchId: string; dryRun?: boolean }) {
  return undoImportBatch(getUndoImportDeps(), userId, input)
}

export function listSavedCsvMappings(userId: string) {
  return listCsvMappings(getImportMappings(), userId)
}

export function removeSavedCsvMapping(userId: string, accountId: string) {
  return removeCsvMapping(getImportMappings(), userId, accountId)
}
