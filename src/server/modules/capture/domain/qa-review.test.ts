/** Casos da revisão QA da FC2-F2-01. */
import { describe, expect, it } from 'vitest'

import { buildAccountRefs } from './accounts'
import { parseQuickAdd } from './parse-quick-add'
import { CASES_ACCOUNTS, CASES_TODAY } from './parse-quick-add.cases'
import type { ParseContext } from './types'

const parse = (input: string, extra: Partial<ParseContext> = {}) =>
  parseQuickAdd(input, { today: CASES_TODAY, accounts: CASES_ACCOUNTS, ...extra })

const refs = (...names: string[]) =>
  buildAccountRefs(names.map((name, i) => ({ id: `c${i}`, name, type: 'CHECKING' as const })))

describe('revisão QA: entradas combinadas', () => {
  it('lê valor, conta e data juntos, com CRLF e tabs', () => {
    expect(parse('mercado\t45,90\r\nnubank ontem\r\n')).toMatchObject({
      amountCents: 4590,
      description: 'mercado',
      account: { id: 'nubank' },
      date: '2026-10-04',
      missing: [],
    })
  })

  it('não adivinha valor colado na palavra', () => {
    expect(parse('mercado45,90 nubank')).toMatchObject({
      amountCents: null,
      needsFallback: true,
    })
  })

  it('pede o valor quando há só a parcela', () => {
    expect(parse('tv 10x c6')).toMatchObject({ amountCents: null, needsFallback: true })
  })

  it('aceita o maior valor de uma coluna Int e recusa o centavo seguinte', () => {
    expect(parse('uber 21474836,47').amountCents).toBe(2_147_483_647)
    expect(parse('uber 21474836,48').amountCents).toBeNull()
  })

  it.each(['+', 'R$', 'r$ reais', '-'])('"%s" sozinho não tem valor', (input) => {
    expect(parse(input)).toMatchObject({ amountCents: null, needsFallback: true })
  })

  it.each([
    ['2027-03-01', 'dia 31', '2027-01-31'],
    ['2029-01-01', '29/02', '2028-02-29'],
    ['2026-12-31', '01/01', '2027-01-01'],
    ['2027-01-01', '31/12', '2026-12-31'],
  ])('com hoje %s, "%s" é %s', (today, expression, date) => {
    expect(parse(`uber 18 ${expression}`, { today }).date).toBe(date)
  })

  it.each(['1.'.repeat(250), 'x'.repeat(500), '#'.repeat(500), '.'.repeat(499) + 'a'])(
    'processa entrada adversarial sem travar',
    (input) => {
      const start = performance.now()
      expect(() => parse(input)).not.toThrow()
      // Limite folgado: só pega explosão (ReDoS), não mede desempenho.
      expect(performance.now() - start).toBeLessThan(2000)
    },
  )
})

describe('revisão QA: buildAccountRefs', () => {
  it('marca como ambíguo o nome repetido com acento diferente', () => {
    const draft = parse('uber 18 itau', { accounts: refs('Itaú', 'itau') })
    expect(draft.account).toBeNull()
    expect(draft.warnings[0]).toEqual({ code: 'AMBIGUOUS_ACCOUNT', candidates: ['c0', 'c1'] })
  })

  it('D-01: parênteses no nome não tornam "nubank" ambíguo', () => {
    const draft = parse('uber 18 nubank', { accounts: refs('Nubank', 'Cartão (Nubank)') })
    expect(draft.account?.id).toBe('c0')
  })

  it('D-01: palavra genérica entre parênteses não vira apelido', () => {
    const draft = parse('mercado 150', { accounts: refs('Vale (Mercado)') })
    expect(draft.account).toBeNull()
    expect(draft.description).toBe('mercado')
  })

  it('D-02: "nubank pj" acha a conta "Nubank - PJ"', () => {
    const draft = parse('uber 18 nubank pj', { accounts: refs('Nubank', 'Nubank - PJ') })
    expect(draft.account?.id).toBe('c1')
    expect(draft.description).toBe('uber')
  })

  it.each([
    ['barra', 'Nubank/PJ'],
    ['ponto', 'Nubank.PJ'],
    ['e comercial', 'Nubank & PJ'],
    ['múltiplos espaços', '  Nubank    PJ  '],
    ['hífen colado', 'Nubank-PJ'],
  ])('nome com %s: "nubank pj" e "pj" acham a conta', (_, name) => {
    const accounts = refs('Nubank', name)
    for (const input of ['uber 18 nubank pj', 'uber 18 pj']) {
      expect(parse(input, { accounts })).toMatchObject({
        account: { id: 'c1' },
        description: 'uber',
        warnings: [],
      })
    }
    expect(parse('uber 18 nubank', { accounts }).account?.id).toBe('c0')
  })

  it('aceita o nome digitado como foi cadastrado', () => {
    const draft = parse('uber 18 nubank - pj', { accounts: refs('Nubank', 'Nubank - PJ') })
    expect(draft).toMatchObject({ account: { id: 'c1' }, description: 'uber' })
  })

  it.each(['-', '...', '()', '& / .', ''])('nome "%s" não gera apelido nem lança', (name) => {
    const accounts = refs(name)
    expect(accounts[0].aliases).toEqual([])
    expect(() => parse(`uber 18 ${name}`, { accounts })).not.toThrow()
  })

  it('não reúne palavras só numéricas em um apelido', () => {
    expect(parse('uber 10 12', { accounts: refs('10/12') }).amountCents).toBe(1000)
  })
})

describe('revisão QA, 2ª rodada', () => {
  it.each([
    [['Nubank', 'Cartão (Nubank)'], 'uber 18 cartao nubank', 'c1'],
    [['Itaú/Poupança'], 'uber 18 itau poupanca', 'c0'],
    [['C6 Bank', 'C6 Bank - Carbon'], 'uber 18 c6 bank', 'c0'],
    [['C6 Bank', 'C6 Bank - Carbon'], 'uber 18 c6 bank carbon', 'c1'],
    [['C6 Bank', 'C6 Bank - Carbon'], 'uber 18 carbon', 'c1'],
    [['Roxinho 💜'], 'uber 18 roxinho', 'c0'],
  ])('contas %j: "%s" é %s', (names, input, id) => {
    expect(parse(input, { accounts: refs(...names) })).toMatchObject({
      account: { id },
      description: 'uber',
      warnings: [],
    })
  })

  it.each([
    [['Ínter', 'INTER'], 'uber 18 inter'],
    [['Nubank PJ', 'Nubank-PJ'], 'uber 18 nubank pj'],
    [['Conta (XP)', 'Conta - XP'], 'uber 18 conta xp'],
  ])('contas %j com nome reunido igual: "%s" é ambíguo', (names, input) => {
    const draft = parse(input, { accounts: refs(...names) })
    expect(draft.account).toBeNull()
    expect(draft.warnings).toEqual([{ code: 'AMBIGUOUS_ACCOUNT', candidates: ['c0', 'c1'] }])
  })

  it('lê a linha de referência com contas derivadas do nome', () => {
    const accounts = refs('Nubank', 'Mercado Pago')
    expect(parse('mercado 45,90 nubank ontem', { accounts })).toMatchObject({
      kind: 'EXPENSE',
      amountCents: 4590,
      account: { id: 'c0' },
      description: 'mercado',
      date: '2026-10-04',
    })
  })

  it.each(['10 dólares', 'u$s 10', '10 eur', 'eur 10', '10 euros', '€ 10', '10€'])(
    '"%s" não vira reais',
    (value) => {
      const draft = parse(`mouse ${value} nubank`)
      expect(draft.amountCents).toBeNull()
      expect(draft.warnings.map((w) => w.code)).toContain('FOREIGN_CURRENCY_UNSUPPORTED')
    },
  )

  it.each(['europa', 'eureka', 'dolarizado'])('"%s" não é moeda estrangeira', (word) => {
    expect(parse(`${word} 10 nubank`)).toMatchObject({
      amountCents: 1000,
      description: word,
      warnings: [],
    })
  })
})
