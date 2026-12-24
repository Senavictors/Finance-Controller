/** Escolhas do formulário de colunas e a montagem do `CsvMapping` (puro, sem React). */
import type { CsvMapping } from './api-types'

export interface CsvFormValues {
  dateColumn: number | null
  descriptionColumn: number | null
  amountMode: CsvMapping['amountMode']
  amountColumn: number | null
  debitColumn: number | null
  creditColumn: number | null
  dateFormat: CsvMapping['dateFormat']
  decimalSeparator: CsvMapping['decimalSeparator']
  invertSign: boolean
}

export function initialCsvForm(suggested: CsvMapping | null): CsvFormValues {
  return {
    dateColumn: suggested?.dateColumn ?? null,
    descriptionColumn: suggested?.descriptionColumn ?? null,
    amountMode: suggested?.amountMode ?? 'SIGNED',
    amountColumn: suggested?.amountColumn ?? null,
    debitColumn: suggested?.debitColumn ?? null,
    creditColumn: suggested?.creditColumn ?? null,
    dateFormat: suggested?.dateFormat ?? 'dd/MM/yyyy',
    decimalSeparator: suggested?.decimalSeparator ?? ',',
    invertSign: suggested?.invertSign ?? false,
  }
}

export type CsvMappingBuild = { ok: true; mapping: CsvMapping } | { ok: false; error: string }

/**
 * Parte da sugestão do servidor (separador, codificação, linhas puladas, coluna de tipo) e aplica
 * as escolhas. Sem sugestão, usa o que o servidor detectou no arquivo: separador, se a primeira
 * linha é cabeçalho e quantas linhas de preâmbulo pular (padrão: `;`, com cabeçalho, nenhuma).
 */
export function buildCsvMapping(
  values: CsvFormValues,
  suggested: CsvMapping | null,
  detected: {
    delimiter?: CsvMapping['delimiter'] | null
    hasHeader?: boolean
    skipRows?: number
  } = {},
): CsvMappingBuild {
  const { dateColumn, descriptionColumn, amountMode } = values
  if (dateColumn === null) return { ok: false, error: 'Escolha a coluna da data.' }
  if (descriptionColumn === null) return { ok: false, error: 'Escolha a coluna da descrição.' }

  const amounts: Pick<
    CsvMapping,
    'amountColumn' | 'debitColumn' | 'creditColumn' | 'typeColumn' | 'typeDebitValues'
  > = {}
  if (amountMode === 'DEBIT_CREDIT') {
    if (values.debitColumn === null || values.creditColumn === null) {
      return { ok: false, error: 'Escolha as colunas de débito e de crédito.' }
    }
    amounts.debitColumn = values.debitColumn
    amounts.creditColumn = values.creditColumn
  } else {
    if (values.amountColumn === null) return { ok: false, error: 'Escolha a coluna do valor.' }
    amounts.amountColumn = values.amountColumn
    if (amountMode === 'ABS_WITH_TYPE') {
      amounts.typeColumn = suggested?.typeColumn
      amounts.typeDebitValues = suggested?.typeDebitValues
    }
  }

  const chosen = [
    dateColumn,
    descriptionColumn,
    amounts.amountColumn,
    amounts.debitColumn,
    amounts.creditColumn,
  ].filter((column): column is number => column !== undefined)
  if (new Set(chosen).size !== chosen.length) {
    return { ok: false, error: 'Cada informação precisa de uma coluna diferente.' }
  }

  return {
    ok: true,
    mapping: {
      delimiter: suggested?.delimiter ?? detected.delimiter ?? ';',
      encoding: suggested?.encoding ?? 'utf-8',
      skipRows: suggested?.skipRows ?? detected.skipRows ?? 0,
      hasHeader: suggested?.hasHeader ?? detected.hasHeader ?? true,
      dateColumn,
      dateFormat: values.dateFormat,
      descriptionColumn,
      amountMode,
      ...amounts,
      invertSign: values.invertSign,
      decimalSeparator: values.decimalSeparator,
    },
  }
}
