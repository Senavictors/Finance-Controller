import { describe, expect, it } from 'vitest'

import { readFixture } from '../../../../../../tests/helpers/fixtures'
import { isValidSource, planEntries } from '../entries'
import { parseOfx } from './ofx'
import { importSourceForAccount, rowsToEntries } from './rows-to-entries'
import { calendarDate, type ParsedRow, type ParsedRowHints } from './types'

const checking = { id: 'Cm_ABC-123', name: 'Conta Exemplo', type: 'CHECKING' }
const card = { id: 'cardexemplo', name: 'Cartão Exemplo', type: 'CREDIT_CARD' }
const row = (amountCents: number, hints?: ParsedRowHints): ParsedRow => ({
  date: calendarDate(2026, 10, 5)!,
  amountCents,
  description: 'LOJA MODELO',
  ...(hints ? { hints } : {}),
})
const run = (rows: ParsedRow[], account = checking) => rowsToEntries({ rows, account })
const codes = (result: ReturnType<typeof run>) => result.warnings.map((w) => w.code)

describe('rowsToEntries', () => {
  it('monta o lançamento e o source por conta', () => {
    const result = run([row(-4290)])
    expect(result.source).toBe('arquivo-cmabc123')
    expect(result.source).toBe(importSourceForAccount(checking.id))
    expect(isValidSource(result.source)).toBe(true)
    expect(result.entries).toEqual([
      {
        externalId: '2026-10-05:-4290:LOJA MODELO:1',
        date: '2026-10-05',
        amountCents: 4290,
        kind: 'expense',
        account: 'Conta Exemplo',
        description: 'LOJA MODELO',
        status: 'CLEARED',
      },
    ])
    expect(result).toMatchObject({ ignored: 0, warnings: [] })
  })

  it('ignora zeros com um aviso só', () => {
    const result = run([row(0), row(0)])
    expect(result.ignored).toBe(2)
    expect(codes(result)).toEqual(['ZERO_AMOUNT'])
    expect(result.warnings[0]?.message).toContain('2')
  })

  it('deixa de fora o que não é gasto nem renda, sem mudar a ocorrência', () => {
    const result = run([
      row(-100, { kind: 'CARD_PAYMENT' }),
      row(-100, { kind: 'TRANSFER' }),
      row(100, { marker: 'DEBT_DISBURSEMENT' }),
      row(100, { marker: 'PIX_CREDIT' }),
      row(-100),
    ])
    expect(result.ignored).toBe(4)
    expect(codes(result)).toEqual(['NON_SPENDING_IGNORED'])
    expect(result.entries.map((e) => e.externalId)).toEqual(['2026-10-05:-100:LOJA MODELO:3'])
  })

  it('positivo é renda, menos estorno e crédito em fatura', () => {
    expect(run([row(100), row(100, { kind: 'REFUND' })]).entries.map((e) => e.kind)).toEqual([
      'income',
      'refund',
    ])
    const onCard = run([row(100), row(100, { kind: 'INCOME' }), row(100, { kind: 'FEE' })], card)
    expect(onCard.entries.map((e) => e.kind)).toEqual(['refund', 'refund', 'refund'])
    expect(onCard.warnings).toEqual([])
  })

  it('ignora dica incompatível com o sinal, uma vez, com contagem', () => {
    const result = run([
      row(-100, { kind: 'INCOME' }),
      row(-100, { kind: 'REFUND' }),
      row(100, { kind: 'FEE' }),
      row(100, { kind: 'INTEREST' }),
      row(100, { kind: 'EXPENSE' }),
    ])
    expect(result.entries.map((e) => e.kind)).toEqual([
      'expense',
      'expense',
      'income',
      'income',
      'income',
    ])
    expect(result.entries.every((e) => e.tags === undefined)).toBe(true)
    expect(codes(result)).toEqual(['HINT_IGNORED'])
    expect(result.warnings[0]?.message).toContain('5')
  })

  it('marca tags, parcela e categoria', () => {
    const { entries } = run(
      [
        row(-1, { kind: 'INTEREST' }),
        row(-2, { kind: 'FEE', marker: 'INTERNATIONAL' }),
        row(-3, { marker: 'PIX_CREDIT' }),
        row(-4, { installment: { current: 2, total: 6 }, categoryHint: ' Mercado ' }),
      ],
      card,
    )
    expect(entries.map((e) => e.tags)).toEqual([
      ['juros'],
      ['tarifa', 'internacional'],
      ['pix-no-credito'],
      undefined,
    ])
    expect(entries[3]).toMatchObject({ notes: 'Parcela 2/6', category: 'Mercado' })
  })

  it('o mesmo arquivo gera os mesmos ids e o lote passa em planEntries', () => {
    const bytes = new TextEncoder().encode(readFixture('ofx/sintetico-conta-corrente.ofx'))
    const first = run(parseOfx(bytes).rows)
    const second = run(parseOfx(bytes).rows)
    const ids = first.entries.map((e) => e.externalId)
    expect(second.entries.map((e) => e.externalId)).toEqual(ids)
    expect(new Set(ids).size).toBe(12)
    expect(ids.filter((id) => id.endsWith(':2'))).toHaveLength(1)
    expect(planEntries(first.source, first.entries).issues).toEqual([])
  })
})

describe('rowsToEntries: preparo das linhas e data da parcela', () => {
  const at = (iso: string) => new Date(`${iso}T12:00:00.000Z`)
  const card = { id: 'card1', name: 'Cartão Teste', type: 'CREDIT_CARD' }
  const checking = { id: 'acc1', name: 'Conta Teste', type: 'CHECKING' }
  const line = (
    date: string,
    amountCents: number,
    description: string,
    hints?: ParsedRow['hints'],
  ): ParsedRow => ({ date: at(date), amountCents, description, ...(hints ? { hints } : {}) })

  it('tira agência, conta e documento mascarado da descrição antes de gravar e de montar a chave', () => {
    const { entries } = rowsToEntries({
      account: checking,
      rows: [
        line(
          '2026-09-02',
          -10000,
          'PIX ENVIADO PESSOA TESTE - •••.000.000-•• - BANCO TESTE Agência: 0000 Conta: 00000-0',
        ),
      ],
    })
    expect(entries[0]?.description).toContain('PIX ENVIADO PESSOA TESTE')
    expect(entries[0]?.description).not.toMatch(/Ag[êe]ncia|Conta:|•|\d{3}\.\d{3}/i)
    expect(entries[0]?.externalId).not.toMatch(/AGENCIA|CONTA 0/)
  })

  it('parcela escrita na descrição de OFX/CSV entra na chave e nas notas', () => {
    const name = 'LOJA EXEMPLO COM NOME BEM COMPRIDO DE VERDADE FILIAL CENTRO'
    const { entries } = rowsToEntries({
      account: card,
      rows: [
        line('2026-09-12', -12000, `${name} - Parcela 2/10`),
        line('2026-09-12', -12000, `${name} - Parcela 3/10`),
        line('2026-09-12', -5000, 'MERCADO EXEMPLO 05/12'),
      ],
    })
    expect(entries[0]?.externalId).toContain(':p2de10:')
    expect(entries[1]?.externalId).toContain(':p3de10:')
    expect(entries[0]?.externalId).not.toBe(entries[1]?.externalId)
    expect(entries[0]?.notes).toBe('Parcela 2/10')
    // "05/12" solto pode ser data: não vira parcela.
    expect(entries[2]?.notes).toBeUndefined()
  })

  it('parcela de fatura listada com a data da compra é gravada no mês da cobrança', () => {
    const statement = { closingDate: at('2026-10-08'), dueDate: at('2026-10-15') }
    const hints = (current: number) => ({ installment: { current, total: 10 } })
    const { entries } = rowsToEntries({
      account: card,
      statement,
      rows: [
        line('2026-07-12', -12000, 'LOJA EXEMPLO 03/10', hints(3)), // julho + 2 = setembro
        line('2026-09-20', -9000, 'OUTRA LOJA 01/03', hints(1)), // primeira parcela: fica
        line('2026-09-25', -7000, 'LOJA NO CICLO 04/06', hints(4)), // já está no ciclo: fica
        line('2026-01-31', -5000, 'LOJA DIA 31 02/04', hints(2)), // fevereiro não tem 31
        line('2026-08-30', -4000, 'LOJA FIM 03/05', hints(3)), // passaria do fechamento
      ],
    })
    expect(entries.map((entry) => entry.date)).toEqual([
      '2026-09-12',
      '2026-09-20',
      '2026-09-25',
      '2026-09-09', // fora do ciclo mesmo deslocada: vai para o começo do ciclo
      '2026-10-08',
    ])
    // A chave de dedupe guarda a data do arquivo.
    expect(entries[0]?.externalId.startsWith('2026-07-12:')).toBe(true)
  })

  it.each([
    ['2026-09-03', '2026-10-05', '2026-10-03'],
    ['2026-09-05', '2026-10-05', '2026-10-05'],
    ['2026-09-01', '2026-10-05', '2026-10-01'],
    ['2026-12-03', '2027-01-05', '2027-01-03'],
    ['2026-01-31', '2026-03-30', '2026-03-01'],
    ['2026-10-31', '2026-12-30', '2026-12-01'],
  ])(
    'parcela 2 comprada em %s, fatura que fecha em %s: gravada em %s, dentro do ciclo',
    (purchase, closing, expected) => {
      const { entries } = rowsToEntries({
        account: card,
        statement: { closingDate: at(closing) },
        rows: [
          line(purchase, -5000, 'LOJA EXEMPLO 02/06', { installment: { current: 2, total: 6 } }),
        ],
      })
      expect(entries[0]?.date).toBe(expected)
      // Nunca depois do fechamento desta fatura.
      expect(at(entries[0]!.date).getTime()).toBeLessThanOrEqual(at(closing).getTime())
    },
  )

  it('com início do período informado (Nubank), o ciclo é o do documento', () => {
    const { entries } = rowsToEntries({
      account: card,
      statement: { periodStart: at('2026-09-08'), periodEnd: at('2026-10-07') },
      rows: [
        line('2026-08-07', -5000, 'Loja Exemplo - Parcela 2/3', {
          installment: { current: 2, total: 3 },
        }),
        line('2026-09-08', -5000, 'Outra Loja - Parcela 3/3', {
          installment: { current: 3, total: 3 },
        }),
      ],
    })
    expect(entries.map((entry) => entry.date)).toEqual(['2026-09-08', '2026-09-08'])
  })

  it('sem ciclo da fatura (OFX/CSV) ou fora de cartão a data fica como veio', () => {
    const rows = [line('2026-07-12', -12000, 'LOJA EXEMPLO Parcela 3/10')]
    expect(rowsToEntries({ account: card, rows }).entries[0]?.date).toBe('2026-07-12')
    expect(
      rowsToEntries({ account: checking, rows, statement: { closingDate: at('2026-10-08') } })
        .entries[0]?.date,
    ).toBe('2026-07-12')
  })

  it('linha de PDF marcada só como gasto ou renda ainda é conferida pela descrição', () => {
    const result = rowsToEntries({
      account: checking,
      rows: [
        line('2026-09-03', -20000, 'APLICACAO RDB', { kind: 'EXPENSE' }),
        line('2026-09-04', 20000, 'RESGATE CDB EXEMPLO', { kind: 'INCOME' }),
        line('2026-09-05', -4290, 'PAGTO FATURA ENERGIA EXEMPLO', { kind: 'EXPENSE' }),
      ],
    })
    expect(result.ignored).toBe(2)
    expect(result.entries.map((entry) => entry.description)).toEqual([
      'PAGTO FATURA ENERGIA EXEMPLO',
    ])
  })
})

describe('rowsToEntries: estorno em extrato sem dica do parser (CSV/OFX)', () => {
  const account = { id: 'acc1', name: 'Conta Teste', type: 'CHECKING' }
  const at = new Date('2026-09-10T12:00:00.000Z')

  it('"Estorno - Compra no débito" positivo abate o gasto; outra entrada continua renda', () => {
    const { entries } = rowsToEntries({
      account,
      rows: [
        {
          date: at,
          amountCents: 5000,
          description: 'Estorno - Compra no débito - MERCADO EXEMPLO',
        },
        { date: at, amountCents: 150000, description: 'Transferência Recebida - EMPRESA EXEMPLO' },
        { date: at, amountCents: -4290, description: 'Estorno de tarifa cobrado' },
      ],
    })
    expect(entries.map((entry) => entry.kind)).toEqual(['refund', 'income', 'expense'])
  })

  it('raiz de CNPJ antes do nome sai da descrição', () => {
    const { entries } = rowsToEntries({
      account,
      rows: [
        {
          date: at,
          amountCents: 150000,
          description: 'Transferência Recebida - 00.000.000 EMPRESA EXEMPLO',
        },
      ],
    })
    expect(entries[0]?.description).toBe('Transferência Recebida - EMPRESA EXEMPLO')
  })
})
