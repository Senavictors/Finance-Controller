import { describe, expect, it } from 'vitest'

import { IMPORT_KINDS } from './api-types'
import {
  ERROR_MESSAGES,
  KIND_LABELS,
  MAX_FILE_BYTES,
  WARNING_MESSAGES,
  errorMessage,
  groupWarnings,
  kindLabel,
  validateFileSize,
} from './import-messages'

const ERROR_CODES = [
  'FILE_EMPTY',
  'FILE_TOO_LARGE',
  'FORMAT_NOT_RECOGNIZED',
  'MAPPING_REQUIRED',
  'MAPPING_INVALID',
  'PDF_PASSWORD_REQUIRED',
  'PDF_PASSWORD_INVALID',
  'PDF_NO_TEXT_LAYER',
  'PDF_TOO_LARGE',
  'PDF_UNREADABLE',
  'PDF_LAYOUT_UNRECOGNIZED',
  'ACCOUNT_NOT_FOUND',
  'ACCOUNT_KIND_MISMATCH',
  'NO_ROWS',
  'IMPORT_TOO_LARGE',
  'RATE_LIMITED',
  'UNAUTHORIZED',
  'INTERNAL_ERROR',
]

const WARNING_CODES = [
  'ZERO_AMOUNT',
  'ROW_ERROR',
  'UNPARSED_LINE',
  'LOW_PARSE_CONFIDENCE',
  'BALANCE_MISMATCH',
  'TOTAL_MISMATCH',
  'DAY_TOTAL_MISMATCH',
  'FUTURE_SECTION_IGNORED',
  'NO_ROWS',
  'HINT_IGNORED',
  'LEDGER_BALANCE',
  'NON_SPENDING_IGNORED',
  'UNCATEGORIZED',
]

describe('mensagens', () => {
  it('cobrem todos os códigos de erro e de aviso', () => {
    for (const code of ERROR_CODES) expect(ERROR_MESSAGES[code], code).toBeTruthy()
    for (const code of WARNING_CODES) expect(WARNING_MESSAGES[code], code).toBeTruthy()
  })

  it('dão prioridade ao servidor e têm reserva para código desconhecido', () => {
    expect(errorMessage('NO_ROWS', 'Do servidor.')).toBe('Do servidor.')
    expect(errorMessage('NO_ROWS')).toBe(ERROR_MESSAGES.NO_ROWS)
    expect(errorMessage('OUTRO')).toMatch(/Não foi possível/)
    expect(errorMessage('NETWORK')).toBe('Sem conexão. Tente de novo.')
  })

  it('rotulam todos os tipos', () => {
    for (const kind of IMPORT_KINDS) expect(KIND_LABELS[kind]).toBeTruthy()
    expect(kindLabel('PDF_NUBANK_FATURA')).toBe('Fatura Nubank (PDF)')
    expect(kindLabel('OUTRO', 'Lote')).toBe('Lote')
  })

  it('agrupam avisos repetidos e põem os fortes primeiro', () => {
    const grouped = groupWarnings([
      ...Array.from({ length: 12 }, () => ({ code: 'UNPARSED_LINE', message: 'linha' })),
      { code: 'BALANCE_MISMATCH', message: 'Saldo não fecha.' },
      { code: 'LOW_PARSE_CONFIDENCE', message: 'Baixa confiança.' },
    ])
    expect(grouped.map((item) => [item.code, item.strong])).toEqual([
      ['BALANCE_MISMATCH', true],
      ['LOW_PARSE_CONFIDENCE', true],
      ['UNPARSED_LINE', false],
    ])
    expect(grouped[2].message).toBe('12 linhas não foram entendidas.')
    expect(grouped[0].message).toBe('Saldo não fecha.')
  })
})

describe('validateFileSize', () => {
  it('aceita 4 MB e recusa 4 MB + 1 byte', () => {
    expect(MAX_FILE_BYTES).toBe(4 * 1024 * 1024)
    expect(validateFileSize(4 * 1024 * 1024)).toBeNull()
    expect(validateFileSize(4 * 1024 * 1024 + 1)).toEqual({
      code: 'FILE_TOO_LARGE',
      message: 'Arquivo maior que 4 MB. Exporte um período menor.',
    })
  })
})
