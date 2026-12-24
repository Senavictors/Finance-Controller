import { describe, expect, it } from 'vitest'

import type { CsvMapping } from './api-types'
import { buildCsvMapping, initialCsvForm } from './csv-mapping-form'

const suggested: CsvMapping = {
  delimiter: '\t',
  encoding: 'windows-1252',
  skipRows: 2,
  hasHeader: true,
  dateColumn: 0,
  dateFormat: 'yyyy-MM-dd',
  descriptionColumn: 1,
  amountMode: 'ABS_WITH_TYPE',
  amountColumn: 2,
  typeColumn: 3,
  typeDebitValues: ['D'],
  invertSign: false,
  decimalSeparator: '.',
}

describe('buildCsvMapping', () => {
  it('monta valor único com sinal a partir das escolhas, sem sugestão', () => {
    const built = buildCsvMapping(
      {
        ...initialCsvForm(null),
        dateColumn: 0,
        descriptionColumn: 2,
        amountColumn: 1,
        invertSign: true,
      },
      null,
    )
    expect(built).toEqual({
      ok: true,
      mapping: {
        delimiter: ';',
        encoding: 'utf-8',
        skipRows: 0,
        hasHeader: true,
        dateColumn: 0,
        dateFormat: 'dd/MM/yyyy',
        descriptionColumn: 2,
        amountMode: 'SIGNED',
        amountColumn: 1,
        invertSign: true,
        decimalSeparator: ',',
      },
    })
  })

  it('usa débito e crédito sem levar a coluna de valor', () => {
    const built = buildCsvMapping(
      {
        ...initialCsvForm(suggested),
        amountMode: 'DEBIT_CREDIT',
        debitColumn: 2,
        creditColumn: 3,
      },
      suggested,
    )
    expect(built.ok && built.mapping).toMatchObject({ debitColumn: 2, creditColumn: 3 })
    expect(built.ok && built.mapping.amountColumn).toBeUndefined()
    expect(built.ok && built.mapping.typeColumn).toBeUndefined()
  })

  it('preserva o que a sugestão trouxe', () => {
    const built = buildCsvMapping(initialCsvForm(suggested), suggested)
    expect(built).toEqual({ ok: true, mapping: suggested })
  })

  it.each([
    [{ dateColumn: null }, /data/],
    [{ descriptionColumn: null }, /descrição/],
    [{ amountColumn: null }, /valor/],
    [{ amountMode: 'DEBIT_CREDIT' as const }, /débito/],
    [{ amountColumn: 0 }, /diferente/],
  ])('recusa escolha incompleta ou repetida %o', (patch, message) => {
    const built = buildCsvMapping({ ...initialCsvForm(suggested), ...patch }, suggested)
    expect(built.ok).toBe(false)
    expect(!built.ok && built.error).toMatch(message)
  })
})

describe('separador detectado pelo servidor', () => {
  const values = { ...initialCsvForm(null), dateColumn: 0, descriptionColumn: 1, amountColumn: 2 }

  it('sem sugestão, usa o separador que o servidor detectou', () => {
    const built = buildCsvMapping(values, null, { delimiter: ',' })
    expect(built.ok && built.mapping.delimiter).toBe(',')
  })

  it('sem sugestão e sem detecção, cai em ponto e vírgula; a sugestão vence a detecção', () => {
    const fallback = buildCsvMapping(values, null)
    expect(fallback.ok && fallback.mapping.delimiter).toBe(';')
    const fromSuggestion = buildCsvMapping(initialCsvForm(suggested), suggested, {
      delimiter: ',',
      hasHeader: false,
      skipRows: 9,
    })
    expect(fromSuggestion.ok && fromSuggestion.mapping).toMatchObject({
      delimiter: '\t',
      hasHeader: true,
      skipRows: 2,
    })
  })

  it('planilha sem cabeçalho não perde a primeira linha; preâmbulo é pulado', () => {
    const built = buildCsvMapping(values, null, { delimiter: ';', hasHeader: false, skipRows: 3 })
    expect(built.ok && built.mapping).toMatchObject({ hasHeader: false, skipRows: 3 })
    const withHeader = buildCsvMapping(values, null, { delimiter: ';' })
    expect(withHeader.ok && withHeader.mapping).toMatchObject({ hasHeader: true, skipRows: 0 })
  })
})
