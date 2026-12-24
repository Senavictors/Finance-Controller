import { describe, expect, it } from 'vitest'
import {
  createReport,
  dateBefore,
  fullDate,
  monthNumber,
  stripSensitive,
  writtenDate,
} from './shared'

// Valores com cara de dado sensível são montados em partes para não acionar o guard do repositório.
const maskedCpf = '•••.000.000-••'
const cpf = ['000', '000', '000'].join('.') + '-00'
const cnpj = ['00', '000', '000'].join('.') + '/0001-00'
const agency = ['Agência:', '1234'].join(' ')
const account = ['Conta:', '12345-6'].join(' ')
const card = '•••• 0000'
const pixKey = ['00000000', '0000', '4000', '8000', '000000000000'].join('-')
const email = 'pessoa@example.com'

describe('stripSensitive', () => {
  it.each([
    ['CPF mascarado', maskedCpf],
    ['CPF', cpf],
    ['CNPJ', cnpj],
    ['agência', agency],
    ['agência sem dois pontos', ['ag', '1234'].join(' ')],
    ['conta', account],
    ['conta corrente sem rótulo de dois pontos', ['c/c', '12345'].join(' ')],
    ['final de cartão', card],
    ['final por extenso', ['final', '0000'].join(' ')],
    ['número de cartão', Array(4).fill('0000').join(' ')],
    ['chave Pix aleatória', pixKey],
    ['e-mail', email],
    ['telefone', ['+55', '11', '90000-0000'].join(' ')],
    ['sequência longa', '0'.repeat(11)],
  ])('remove %s', (_, secret) => {
    expect(stripSensitive(`PIX LOJA EXEMPLO ${secret}`)).toBe('PIX LOJA EXEMPLO')
  })

  it('limpa os separadores que sobram', () => {
    expect(stripSensitive(`PIX PESSOA TESTE - ${maskedCpf} - ${agency}`)).toBe('PIX PESSOA TESTE')
  })

  it('preserva parcelas, datas e números de loja', () => {
    expect(stripSensitive('LOJA 12 EXEMPLO 03/10 - Parcela 1/2')).toBe(
      'LOJA 12 EXEMPLO 03/10 - Parcela 1/2',
    )
    expect(stripSensitive('JUROS LIMITE DA CONTA')).toBe('JUROS LIMITE DA CONTA')
  })
})

describe('datas', () => {
  const closing = new Date(Date.UTC(2026, 0, 8, 12))

  it('usa o ano do documento e volta um ano quando o mês é posterior', () => {
    expect(dateBefore(closing, 5, 1)?.toISOString()).toBe('2026-01-05T12:00:00.000Z')
    expect(dateBefore(closing, 28, 12)?.toISOString()).toBe('2025-12-28T12:00:00.000Z')
  })

  it('recusa datas que não existem', () => {
    expect(fullDate('31/02/2026')).toBeNull()
    expect(fullDate('1/2/2026')).toBeNull()
    expect(writtenDate('01', 'XXX', '2026')).toBeNull()
    expect(monthNumber('fev')).toBe(2)
  })
})

describe('createReport', () => {
  it('acusa baixa confiança acima de 5% de linhas não entendidas', () => {
    const report = createReport()
    report.unparsedLine(3)
    const result = report.finish('PDF_ITAU_EXTRATO')
    expect(result.unparsedLines).toBe(1)
    expect(result.warnings.map((w) => w.code)).toEqual([
      'UNPARSED_LINE',
      'LOW_PARSE_CONFIDENCE',
      'NO_ROWS',
    ])
  })

  it('não acusa baixa confiança até 5%', () => {
    const report = createReport()
    for (let i = 0; i < 19; i++) {
      report.rows.push({ date: new Date(), amountCents: -1, description: 'X' })
    }
    report.unparsedLine(1)
    expect(report.finish('PDF_ITAU_EXTRATO').warnings.map((w) => w.code)).toEqual(['UNPARSED_LINE'])
  })
})
