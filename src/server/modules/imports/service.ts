/**
 * Importação ligada ao Prisma real. Separado de `./index` para que testes com dependências em
 * memória não carreguem o cliente do banco.
 */
import { importEntries, type ImportEntriesInput } from './application/import-entries'
import { importFile, type ImportFileInput } from './application/import-file'
import type { ImportBatchSummary } from './application/ports'
import { getFileImportDeps, getImportDeps } from './infra/default-deps'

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
  return getImportDeps().batches.listRecent(userId, limit)
}
