/** Mapeamento de colunas de CSV salvo por conta: listar, salvar, remover e reaplicar. */
import { csvMappingSchema, type CsvMapping } from '../domain/file/csv-mapping'
import { headerSignature } from '../domain/file/header-signature'
import { FileImportError } from '../domain/file/types'
import type { ImportMappingRepository, SavedCsvMapping } from './ports'

export function listCsvMappings(
  mappings: ImportMappingRepository,
  userId: string,
): Promise<SavedCsvMapping[]> {
  return mappings.list(userId)
}

/** A posse da conta é conferida pelo repositório; `bytes` só serve para a assinatura. */
export async function saveCsvMapping(
  mappings: ImportMappingRepository,
  userId: string,
  accountId: string,
  mapping: unknown,
  bytes: Uint8Array,
): Promise<void> {
  const parsed = csvMappingSchema.safeParse(mapping)
  if (!parsed.success) {
    throw new FileImportError('MAPPING_INVALID', 'O mapeamento das colunas está incompleto.')
  }
  await mappings.save(userId, accountId, {
    ...parsed.data,
    headerSignature: headerSignature(bytes, parsed.data),
  })
}

export function removeCsvMapping(
  mappings: ImportMappingRepository,
  userId: string,
  accountId: string,
): Promise<boolean> {
  return mappings.remove(userId, accountId)
}

/** O mapeamento salvo da conta, só se o arquivo tiver as mesmas colunas de quando foi salvo. */
export async function findSavedMapping(
  mappings: ImportMappingRepository | undefined,
  userId: string,
  accountId: string,
  bytes: Uint8Array,
): Promise<CsvMapping | null> {
  if (!mappings) return null
  const saved = await mappings.find(userId, accountId)
  if (!saved) return null
  const parsed = csvMappingSchema.safeParse(saved.mapping)
  if (!parsed.success) return null
  const expected = (saved.mapping as { headerSignature?: unknown }).headerSignature
  return expected === headerSignature(bytes, parsed.data) ? parsed.data : null
}
