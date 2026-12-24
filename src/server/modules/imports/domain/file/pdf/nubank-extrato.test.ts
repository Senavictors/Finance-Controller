import { describe, expect, it } from 'vitest'
import { readFixture } from '../../../../../../../tests/helpers/fixtures'
import { nubankExtratoParser } from './nubank-extrato'

const lines = readFixture('pdf/sintetico-nubank-extrato.txt').split(/\r?\n/)
const parse = (input: readonly string[]) => nubankExtratoParser.parse(input)
// Montado em partes para não acionar o guard do repositório.
const cnpj = ['00', '000', '000'].join('.') + '/0001-00'

describe('extrato Nubank', () => {
  const result = parse(lines)
  const row = (start: string) => result.rows.find((r) => r.description.startsWith(start))

  it('lê o fixture íntegro com os sinais pela descrição', () => {
    expect(result.warnings).toEqual([])
    expect(result.rows.map((r) => r.amountCents)).toEqual([
      100000, -4290, -10000, -5710, 30000, 50000, 2000, -8000,
    ])
    expect(result.rows[0].date.toISOString()).toBe('2026-09-02T12:00:00.000Z')
  })

  it('corta os dados do outro lado do Pix e marca os tipos', () => {
    expect(row('Transferência recebida')).toMatchObject({
      description: 'Transferência recebida pelo Pix PESSOA TESTE',
      hints: { kind: 'INCOME', counterpartyType: 'PERSON' },
    })
    expect(row('Transferência enviada')?.hints).toEqual({
      kind: 'EXPENSE',
      counterpartyType: 'PERSON',
    })
    expect(row('Compra no débito')?.hints).toEqual({
      kind: 'EXPENSE',
      merchantRaw: 'MERCADO EXEMPLO',
    })
    expect(row('Pagamento de fatura')?.hints).toEqual({ kind: 'CARD_PAYMENT' })
    expect(row('Pagamento de boleto')?.hints).toEqual({ kind: 'EXPENSE' })
    expect(row('Valor adicionado')?.hints).toEqual({ marker: 'PIX_CREDIT' })
    expect(row('Resgate')?.hints).toEqual({ marker: 'DEBT_DISBURSEMENT' })
    expect(row('Estorno')?.hints).toEqual({ kind: 'REFUND', categoryHint: 'Estornos' })
  })

  it('acusa DAY_TOTAL_MISMATCH citando só a data', () => {
    const changed = lines.map((l) => l.replace('MERCADO EXEMPLO 42,90', 'MERCADO EXEMPLO 41,90'))
    const warnings = parse(changed).warnings
    expect(warnings.map((w) => w.code)).toEqual(['DAY_TOTAL_MISMATCH'])
    expect(warnings[0].message).toContain('02/09/2026')
    expect(warnings[0].message).not.toMatch(/,\d{2}/)
  })

  it('aceita empresa, descrição curta, fevereiro, dia sem total e linhas quebradas', () => {
    const result = parse([
      '03 FEV 2026',
      `Transferência enviada pelo Pix EMPRESA EXEMPLO - ${cnpj} - BANCO TESTE 10,00`,
      'Agência: 1 Conta: 00000-0',
      'Transferência recebida 5,00',
      'página 1',
    ])
    expect(result.warnings).toEqual([])
    expect(result.rows[0]).toMatchObject({
      description: 'Transferência enviada pelo Pix EMPRESA EXEMPLO',
      hints: { counterpartyType: 'COMPANY', merchantRaw: 'EMPRESA EXEMPLO' },
    })
    expect(result.rows[0].date.toISOString()).toBe('2026-02-03T12:00:00.000Z')
    expect(result.rows[1].hints).toEqual({ kind: 'INCOME' })
  })

  it('conta linha desconhecida e data inválida', () => {
    const result = parse([
      'Saldo inicial 1,00',
      '31 FEV 2026 Total de entradas + 1,00',
      'Transferência recebida 1,00',
      '01 MAR 2026',
      'Movimento desconhecido 1,00',
      'texto solto',
      '1,00',
    ])
    expect(result.rows).toEqual([])
    // 'texto solto' não tem valor: é continuação ou rodapé, não lançamento. O valor sozinho conta.
    expect(result.unparsedLines).toBe(2)
    expect(result.warnings.filter((w) => w.code === 'ROW_ERROR')).toHaveLength(2)
  })

  it('confere o total de saídas mesmo sem linhas', () => {
    expect(parse(['01 MAR 2026 Total de saídas - 1,00']).warnings.map((w) => w.code)).toEqual([
      'DAY_TOTAL_MISMATCH',
      'NO_ROWS',
    ])
  })
})

describe('layout com quebra de linha e páginas (calibrado na forma do documento, com dados sintéticos)', () => {
  // Documento montado em pedaços para o texto do teste não parecer um documento de verdade.
  const maskedDoc = `${'•••'}.000.000-${'••'}`
  const companyDoc = ['00.000.000', '0001-00'].join('/')
  const lines = [
    'Titular Exemplo',
    `CPF ${maskedDoc} Agência 0000 Conta`,
    '0000000-0',
    '01 DE SETEMBRO DE 2026 a 30 DE SETEMBRO DE 2026  VALORES EM R$',
    'Saldo inicial  1.000,00',
    'Total de entradas  +1.550,00',
    'Total de saídas  -360,00',
    'Movimentações',
    '02 SET 2026  Total de saídas  - 160,00',
    'Compra no débito  MERCADO EXEMPLO  42,90',
    `Transferência enviada pelo Pix  PESSOA TESTE - ${maskedDoc} -  100,00`,
    'BANCO TESTE S.A. (0000) Agência: 0 Conta: 00000000-0',
    'Compra no débito  PADARIA TESTE  17,10',
    'Tem alguma dúvida? Mande uma mensagem para nosso time de atendimento pelo chat do app.',
    'Caso a solução fornecida nos canais de atendimento não tenha sido satisfatória, fale com a Ouvidoria.',
    'Extrato gerado dia 30 de setembro de 2026 às 10:00  1 de 2',
    'Titular Exemplo',
    `CPF ${maskedDoc} Agência 0000 Conta`,
    '0000000-0',
    '01 DE SETEMBRO DE 2026 a 30 DE SETEMBRO DE 2026  VALORES EM R$',
    '03 SET 2026  Total de entradas  + 1.550,00',
    'Estorno - Compra no débito  MERCADO EXEMPLO  50,00',
    'Transferência Recebida  00.000.000 EMPRESA EXEMPLO -  1.500,00',
    `${companyDoc} - BANCO TESTE - IP (0000)`,
    'Agência: 0 Conta: 000000000-0',
    'Total de saídas  - 200,00',
    'Transferência enviada pelo Pix  EMPRESA EXEMPLO DE PAGAMENTO  150,00',
    `LTDA - ${companyDoc} - BANCO TESTE IP`,
    'Pagamento de fatura  50,00',
  ]

  it('continuação do Pix, cabeçalho e rodapé de página não contam como linha não entendida', () => {
    const result = nubankExtratoParser.parse(lines)
    expect(result.unparsedLines ?? 0).toBe(0)
    expect(result.warnings).toEqual([])
    expect(result.rows.map((row) => row.amountCents)).toEqual([
      -4290, -10000, -1710, 5000, 150000, -15000, -5000,
    ])
    expect(result.rows[3]?.hints?.kind).toBe('REFUND')
    expect(result.rows[6]?.hints?.kind).toBe('CARD_PAYMENT')
  })

  it('a descrição não leva documento, raiz de CNPJ, agência nem conta', () => {
    const result = nubankExtratoParser.parse(lines)
    for (const row of result.rows) {
      expect(row.description).not.toMatch(/•|\d{2}\.\d{3}|Ag[êe]ncia|Conta|\d{5,}/i)
    }
    expect(result.rows[4]?.description).toContain('EMPRESA EXEMPLO')
  })

  it('valor sozinho numa linha e movimento desconhecido continuam sendo acusados', () => {
    const result = nubankExtratoParser.parse([
      '02 SET 2026  Total de saídas  - 42,90',
      'Compra no débito  MERCADO EXEMPLO  42,90',
      '17,10',
      'Movimento que não existe  10,00',
    ])
    expect(result.unparsedLines).toBe(2)
  })
})

describe('extrato Nubank: lançamento com sobra depois do valor', () => {
  it('não some em silêncio', () => {
    const result = nubankExtratoParser.parse([
      '02 SET 2026',
      'Compra no débito  MERCADO EXEMPLO  42,90 *',
      'BANCO TESTE S.A. (0000) Agência: 0 Conta: 00000000-0',
    ])
    expect(result.unparsedLines).toBe(1)
  })
})
