/**
 * Importação ligada ao Prisma real. Separado de `./index` para que testes com dependências em
 * memória não carreguem o cliente do banco.
 */
import { importEntries, type ImportEntriesInput } from './application/import-entries'
import { getImportDeps } from './infra/default-deps'

export function runImportEntries(userId: string, input: ImportEntriesInput) {
  return importEntries(getImportDeps(), { userId }, input)
}
