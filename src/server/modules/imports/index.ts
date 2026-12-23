/**
 * API pública do módulo `imports` (ADR-033): importação de lotes já normalizados. Não importa
 * `@/server/db`; a instância ligada ao Prisma vem de `./service`.
 */
export {
  importEntries,
  type ImportEntriesInput,
  type ImportEntriesResult,
} from './application/import-entries'
export type {
  ImportDeps,
  ImportContext,
  NewImportAccount,
  NewImportCategory,
} from './application/ports'
export {
  ENTRY_KINDS,
  ENTRY_STATUSES,
  MAX_ENTRIES_PER_BATCH,
  type EntryIssue,
  type EntryKind,
  type EntryStatus,
  type ImportEntryInput,
} from './domain/entries'
export { ImportError, isImportError, type ImportErrorCode } from './domain/errors'
