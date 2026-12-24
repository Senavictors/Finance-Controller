/** Assinatura das colunas de um CSV, para não reaplicar um mapeamento salvo a outro leiaute. */
import { decodeText, readCsv } from './csv'
import type { CsvMapping } from './csv-mapping'

/**
 * Com cabeçalho: os nomes das colunas normalizados. Sem cabeçalho: só a quantidade de colunas
 * (a primeira linha é um lançamento e nunca é guardada).
 */
export function headerSignature(bytes: Uint8Array, mapping: CsvMapping): string {
  const records = readCsv(decodeText(bytes, mapping.encoding), mapping.delimiter)
  const row = records[mapping.skipRows] ?? []
  if (!mapping.hasHeader) return `colunas:${row.length}`
  return row
    .map((cell) => cell.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase())
    .join('|')
}
