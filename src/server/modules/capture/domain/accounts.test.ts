import { describe, expect, it } from 'vitest'

import { buildAccountRefs, matchAccounts, type AccountSource } from './accounts'
import { parseQuickAdd } from './parse-quick-add'

const source = (id: string, name: string, issuerKey: string | null = null): AccountSource => ({
  id,
  name,
  issuerKey,
  type: 'CHECKING',
})
const aliasesOf = (accounts: AccountSource[]) =>
  Object.fromEntries(buildAccountRefs(accounts).map((ref) => [ref.id, ref.aliases]))

describe('buildAccountRefs', () => {
  it('deriva nome inteiro e palavras exclusivas', () => {
    expect(aliasesOf([source('a', 'Nubank'), source('b', 'Nubank PJ')])).toEqual({
      a: ['nubank'],
      b: ['nubank pj', 'pj'],
    })
  })

  it('faz "nubank" sozinho resolver para a conta de mesmo nome', () => {
    const accounts = buildAccountRefs([
      source('a', 'Nubank', 'nubank'),
      source('b', 'Nubank PJ', 'nubank'),
    ])
    expect(matchAccounts('uber nubank', accounts).map((m) => m.ids)).toEqual([['a']])
    expect(matchAccounts('uber nubank pj', accounts).map((m) => m.ids)).toEqual([['b']])
  })

  it('usa o issuerKey quando só uma conta o usa', () => {
    expect(aliasesOf([source('a', 'Roxinho', 'nubank'), source('b', 'Carteira')])).toEqual({
      a: ['roxinho', 'nubank'],
      b: ['carteira'],
    })
  })

  it('não dá a uma conta o issuerKey que é o nome de outra', () => {
    expect(aliasesOf([source('a', 'Nubank'), source('b', 'Reserva', 'nubank')]).b).toEqual([
      'reserva',
    ])
  })

  it('não transforma palavras genéricas em apelido', () => {
    const accounts = [
      source('mp', 'Mercado Pago', 'mercado-pago'),
      source('cc', 'Cartão de Crédito Itaú'),
      source('nu', 'Nubank'),
    ]
    expect(aliasesOf(accounts)).toEqual({
      mp: ['mercado pago'],
      cc: ['cartao de credito itau', 'itau'],
      nu: ['nubank'],
    })
    const draft = parseQuickAdd('mercado 150 de queijo nubank', {
      today: '2026-10-05',
      accounts: buildAccountRefs(accounts),
    })
    expect(draft).toMatchObject({ account: { id: 'nu' }, description: 'mercado de queijo' })
  })

  it('não cria apelido numérico que engula o valor', () => {
    const accounts = buildAccountRefs([source('a', 'Conta 99'), source('b', '2024')])
    expect(matchAccounts('uber 99', accounts)).toEqual([])
    expect(matchAccounts('uber 2024', accounts)).toEqual([])
    expect(matchAccounts('uber conta 99', accounts).map((m) => m.ids)).toEqual([['a']])
  })

  it('tolera nome vazio', () => {
    expect(aliasesOf([source('a', '  ')])).toEqual({ a: [] })
  })
})
