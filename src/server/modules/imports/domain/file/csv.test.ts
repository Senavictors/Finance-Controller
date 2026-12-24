import { describe, expect, it } from 'vitest'

import { readFixture } from '../../../../../../tests/helpers/fixtures'
import { csvMappingSchema, type CsvMapping } from './csv-mapping'
import { decodeText, detectDelimiter, parseCsv, readCsv, suggestCsvMapping } from './csv'

const encode = (text: string) => new TextEncoder().encode(text)
const base: CsvMapping = {
  delimiter: ';',
  encoding: 'utf-8',
  skipRows: 0,
  hasHeader: true,
  dateColumn: 0,
  dateFormat: 'dd/MM/yyyy',
  descriptionColumn: 1,
  amountMode: 'SIGNED',
  amountColumn: 2,
  invertSign: false,
  decimalSeparator: ',',
}
const parse = (lines: string[], extra: Partial<CsvMapping> = {}) =>
  parseCsv(encode(lines.join('\n')), { ...base, hasHeader: false, ...extra })
const amounts = (result: ReturnType<typeof parseCsv>) => result.rows.map((r) => r.amountCents)

describe('readCsv', () => {
  it('trata aspas, delimitador e quebra dentro de aspas, BOM, CRLF e fim em branco', () => {
    expect(readCsv('\ufeffa;"b;c";"d ""e""\r\nf"\r\n1;2"x;\r\n\r\n', ';')).toEqual([
      ['a', 'b;c', 'd "e"\r\nf'],
      ['1', '2"x', ''],
    ])
    expect(readCsv('a,""', ',')).toEqual([['a', '']])
    expect(readCsv('', ';')).toEqual([])
  })
})

describe('decodeText', () => {
  it('cai para windows-1252 quando o UTF-8 é inválido', () => {
    const bytes = new Uint8Array([0x41, 0xc7, 0xc3, 0x4f])
    expect(decodeText(bytes)).toBe('AÇÃO')
    expect(decodeText(bytes, 'windows-1252')).toBe('AÇÃO')
    expect(decodeText(encode('AÇÃO'))).toBe('AÇÃO')
  })
})

describe('detectDelimiter', () => {
  it('prefere ; e tabulação à vírgula decimal', () => {
    expect(detectDelimiter('a;1,00\nb;2,00')).toBe(';')
    expect(detectDelimiter('a\t1,00\nb\t2,00')).toBe('\t')
    expect(detectDelimiter('a,1\nb,2')).toBe(',')
    expect(detectDelimiter('uma frase\noutra frase')).toBeNull()
    expect(detectDelimiter('a;b')).toBeNull()
  })
})

describe('suggestCsvMapping', () => {
  it('sugere o mapeamento do extrato com ;', () => {
    const suggestion = suggestCsvMapping(readFixture('csv/sintetico-extrato.csv'))
    expect(suggestion.mapping).toEqual(base)
    expect(suggestion.headers).toEqual(['Data', 'Descrição', 'Valor'])
    expect(suggestion.sampleRows).toHaveLength(5)
  })

  it('sugere débito e crédito em colunas separadas', () => {
    const { mapping } = suggestCsvMapping(readFixture('csv/sintetico-debito-credito.csv'))
    expect(mapping).toMatchObject({ amountMode: 'DEBIT_CREDIT', debitColumn: 2, creditColumn: 3 })
  })

  it('sugere vírgula como separador, ponto decimal e data ISO', () => {
    const { mapping } = suggestCsvMapping(readFixture('csv/sintetico-virgula-en.csv'))
    expect(mapping).toMatchObject({
      delimiter: ',',
      dateFormat: 'yyyy-MM-dd',
      decimalSeparator: '.',
      amountMode: 'SIGNED',
    })
  })

  it('pula o preâmbulo e reconhece coluna de tipo', () => {
    const text = [
      'BANCO EXEMPLO;;;',
      'Data Lançamento;Histórico;Valor;Tipo',
      '01/10/26;MERCADO EXEMPLO;45;D',
      '02/10/26;CREDITO EXEMPLO;100;C',
    ].join('\n')
    expect(suggestCsvMapping(text).mapping).toMatchObject({
      skipRows: 1,
      dateColumn: 0,
      descriptionColumn: 1,
      dateFormat: 'dd/MM/yy',
      amountMode: 'ABS_WITH_TYPE',
      typeColumn: 3,
      typeDebitValues: ['D'],
      decimalSeparator: ',',
    })
  })

  it.each([
    ['sem cabeçalho', '01/10/2026;MERCADO EXEMPLO;-1,00\n02/10/2026;POSTO MODELO;-2,00'],
    ['sem valor', 'Data;Descrição\n01/10/2026;MERCADO EXEMPLO'],
    ['sem descrição', 'Data;Valor\n01/10/2026;-1,00'],
    ['data desconhecida', 'Data;Descrição;Valor\nontem;MERCADO EXEMPLO;-1,00'],
    ['decimal contraditório', 'Data;Descrição;Valor\n01/10/2026;A;1,00\n02/10/2026;B;1.00'],
    ['sem dados', 'Data;Descrição;Valor\n;;'],
    ['vazio', ''],
  ])('não sugere: %s', (_name, text) => {
    expect(suggestCsvMapping(text).mapping).toBeNull()
  })
})

describe('parseCsv', () => {
  it('importa o extrato sintético', () => {
    const result = parseCsv(encode(readFixture('csv/sintetico-extrato.csv')), base)
    expect(result.kind).toBe('CSV')
    expect(result.rows).toHaveLength(10)
    expect(result.warnings).toEqual([])
    expect(result.rows[4]?.description).toBe('FARMACIA TESTE; FILIAL EXEMPLO')
    expect(result.rows[9]).toMatchObject({
      date: new Date('2026-12-31T12:00:00.000Z'),
      amountCents: -123456,
    })
  })

  it('aceita 1.234,56, -42,90, R$ 42,90 e BOM', () => {
    const result = parse([
      '\ufeff01/10/2026;A;1.234,56',
      '01/10/2026;B;-42,90',
      '01/10/2026;;R$ 42,90',
      '',
    ])
    expect(amounts(result)).toEqual([123456, -4290, 4290])
    expect(result.rows[2]?.description).toBe('Sem descrição')
  })

  it('débito vira negativo e crédito positivo', () => {
    const result = parseCsv(encode(readFixture('csv/sintetico-debito-credito.csv')), {
      ...base,
      amountMode: 'DEBIT_CREDIT',
      debitColumn: 2,
      creditColumn: 3,
    })
    expect(amounts(result)).toEqual([-4590, 350000, -3250, 1575])
  })

  it('lê o CSV em inglês', () => {
    const result = parseCsv(encode(readFixture('csv/sintetico-virgula-en.csv')), {
      ...base,
      delimiter: ',',
      dateFormat: 'yyyy-MM-dd',
      decimalSeparator: '.',
    })
    expect(amounts(result)).toEqual([-4590, 123456, -3250])
  })

  it('inverte o sinal sem gerar zero negativo', () => {
    const result = parse(['01/10/26;A;10,00', '01/10/26;B;0,00'], {
      invertSign: true,
      dateFormat: 'dd/MM/yy',
    })
    expect(amounts(result)).toEqual([-1000, 0])
    expect(Object.is(result.rows[1]?.amountCents, 0)).toBe(true)
  })

  it('usa a coluna de tipo', () => {
    const result = parse(
      ['01/10/2026;A;10,00;Débito', '01/10/2026;B;-10,00;C', '01/10/2026;C;1,00;'],
      { amountMode: 'ABS_WITH_TYPE', typeColumn: 3, typeDebitValues: ['debito'] },
    )
    expect(amounts(result)).toEqual([-1000, 1000])
    expect(result.unparsedLines).toBe(1)
  })

  it('linha ruim vira ROW_ERROR com o número e não derruba o lote', () => {
    const result = parseCsv(
      encode(
        'Data;Descrição;Valor\n31/02/2026;SEGREDO;1,00\nx;B;1,00\n01/10/2026;C;abc\n01/10/2026;D;1,00',
      ),
      base,
    )
    expect(result.rows).toHaveLength(1)
    expect(result.warnings.map((w) => w.line)).toEqual([2, 3, 4])
    expect(JSON.stringify(result.warnings)).not.toContain('SEGREDO')
  })

  it('débito e crédito ambíguos ou vazios são erro', () => {
    const result = parse(
      ['01/10/2026;A;1,00;2,00', '01/10/2026;B;;', '01/10/2026;C;x;', '01/10/2026;D'],
      { amountMode: 'DEBIT_CREDIT', debitColumn: 2, creditColumn: 3 },
    )
    expect(result.rows).toEqual([])
    expect(result.unparsedLines).toBe(4)
    expect(result.warnings.at(-1)?.code).toBe('NO_ROWS')
  })

  it('recusa mapeamento incompleto', () => {
    for (const amountMode of ['SIGNED', 'DEBIT_CREDIT', 'ABS_WITH_TYPE'] as const) {
      const mapping = { ...base, amountMode, amountColumn: undefined }
      expect(csvMappingSchema.safeParse(mapping).success).toBe(false)
      expect(() => parseCsv(encode('a'), mapping)).toThrow(
        expect.objectContaining({ code: 'MAPPING_INVALID' }),
      )
    }
  })
})

describe('amostra para o mapeamento manual', () => {
  it('sem cabeçalho, inclui a primeira linha; com cabeçalho desconhecido, não', () => {
    const data = '01/10/2026;MERCADO EXEMPLO;-1,00\n02/10/2026;POSTO MODELO;-2,00'
    expect(suggestCsvMapping(data).sampleRows).toHaveLength(2)
    expect(suggestCsvMapping(`Quando;O que;Quanto\n${data}`).sampleRows).toHaveLength(2)
  })
})

describe('suggestCsvMapping: preâmbulo com a largura da tabela', () => {
  it('linha de preâmbulo com menos células preenchidas não vira cabeçalho', () => {
    const text = [
      'Titular;TITULAR EXEMPLO;',
      'Periodo;setembro;',
      'Quando;Onde;Quanto',
      '01/09/2026;MERCADO EXEMPLO;-45,90',
      '02/09/2026;POSTO MODELO;-120,00',
      '03/09/2026;PADARIA TESTE;-32,50',
    ].join('\n')
    const suggestion = suggestCsvMapping(text)
    expect(suggestion.headers).toEqual(['Quando', 'Onde', 'Quanto'])
    expect(suggestion.skipRows).toBe(2)
    expect(suggestion.hasHeader).toBe(true)
  })
})
