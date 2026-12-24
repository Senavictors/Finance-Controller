import { describe, expect, it } from 'vitest'

import { runRules } from './engine'
import { regexProblem } from './regex-safety'
import { ruleDraftSchema, type EngineRule, type RuleInput } from './types'

const input: RuleInput = {
  rawDescription: 'PAG*Padaria Sintética',
  merchantKey: 'padaria sintetica',
  amountCents: -2500,
  accountId: 'sintetico-conta',
  kind: 'EXPENSE',
  direction: 'out',
}

let seq = 0
function rule(patch: Partial<EngineRule>): EngineRule {
  seq += 1
  return {
    id: `sintetico-r${seq}`,
    name: `sintetico-regra-${seq}`,
    stage: 'DEFAULT',
    priority: 100,
    origin: 'USER',
    isActive: true,
    createdAt: new Date('2030-01-01T12:00:00.000Z'),
    conditions: { field: 'rawDescription', op: 'contains', value: 'padaria' },
    actions: [{ type: 'setCategory', categoryId: 'c1' }],
    ...patch,
  }
}
const category = (id: string) => [{ type: 'setCategory' as const, categoryId: id }]

describe('runRules', () => {
  it('menor prioridade vence no DEFAULT e explica qual regra casou', () => {
    const second = rule({ priority: 20, actions: category('b') })
    const first = rule({ priority: 10, actions: category('a') })
    const outcome = runRules([second, first], input)
    expect(outcome.patch.categoryId).toBe('a')
    expect(outcome.applied).toEqual([expect.objectContaining({ ruleId: first.id })])
    expect(outcome.categoryRuleId).toBe(first.id)
  })

  it('regra do dono vence a aprendida mesmo com prioridade pior', () => {
    const learned = rule({ origin: 'LEARNED', priority: 1, actions: category('a') })
    const user = rule({ priority: 50, actions: category('b') })
    expect(runRules([learned, user], input).patch.categoryId).toBe('b')
  })

  it('PRE muda o estabelecimento visto depois; POST sempre roda', () => {
    const pre = rule({ stage: 'PRE', actions: [{ type: 'setMerchant', name: 'novo nome' }] })
    const byKey = rule({ conditions: { field: 'merchantKey', op: 'equals', value: 'Novo Nome' } })
    const post = rule({
      stage: 'POST',
      actions: [
        { type: 'addTags', tags: ['fixo'] },
        { type: 'excludeFromBudget', value: true },
      ],
    })
    const outcome = runRules([post, byKey, pre], input)
    expect(outcome.patch).toEqual({
      merchantName: 'novo nome',
      categoryId: 'c1',
      tags: ['fixo'],
      excludeFromBudget: true,
    })
  })

  it('campo travado não muda, mas os outros sim', () => {
    const both = rule({
      actions: [...category('a'), { type: 'addTags', tags: ['x'] }],
    })
    const outcome = runRules([both], { ...input, userLocked: { categoryId: true } })
    expect(outcome.patch).toEqual({ tags: ['x'] })
    expect(outcome.skippedLocked).toEqual(['categoryId'])
  })

  it('ignora regra desligada e markReviewed de regra aprendida', () => {
    const off = rule({ isActive: false })
    const learned = rule({ origin: 'LEARNED', actions: [{ type: 'markReviewed' }] })
    expect(runRules([off, learned], input).patch).toEqual({})
  })

  it.each([
    [{ field: 'amountCents', op: 'between', value: [1000, 5000] }, true],
    [{ field: 'amountCents', op: 'gte', value: 2501 }, false],
    [{ not: { field: 'accountId', op: 'equals', value: 'outra' } }, true],
    [{ field: 'merchantKey', op: 'in', value: ['x', 'PADARIA SINTÉTICA'] }, true],
    [{ field: 'rawDescription', op: 'startsWith', value: 'pag*pada' }, true],
    [{ field: 'rawDescription', op: 'regex', value: 'sint[ée]tica$' }, true],
    [
      {
        all: [
          { field: 'direction', op: 'equals', value: 'out' },
          { any: [{ field: 'kind', op: 'equals', value: 'income' }] },
        ],
      },
      false,
    ],
  ] as const)('condição %j => %s', (conditions, expected) => {
    const parsed = ruleDraftSchema.parse({ name: 'r', conditions, actions: category('a') })
    const outcome = runRules([rule({ conditions: parsed.conditions })], input)
    expect(outcome.categoryRuleId !== null).toBe(expected)
  })
})

describe('regex', () => {
  it.each([
    '(a+)+$',
    '(.*)*',
    '(a|aa)+',
    '((ab)+c)*',
    'a*b*c*d*',
    '(a)\\1',
    'x'.repeat(201),
    '(',
    '(a?a?)+$',
    'a*a*a*b',
    '(a?){20}a{20}',
    '(?:a??)*',
    '((a?)b)+',
    'a?'.repeat(20) + 'a'.repeat(20),
    '(a|aa)'.repeat(12),
  ])('recusa %s', (pattern) => expect(regexProblem(pattern)).not.toBeNull())

  it.each([
    'uber|99',
    '^posto \\d+',
    'uber\\s*(eats)?\\s?trip',
    '^pix .*?loja',
    '\\d{2}/\\d{2}/\\d{4}',
    '(?:loja )?exemplo',
    '[(a+)]+',
  ])('aceita %s', (pattern) => expect(regexProblem(pattern)).toBeNull())

  it('a validação da regra recusa regex perigosa', () => {
    const result = ruleDraftSchema.safeParse({
      name: 'r',
      conditions: { field: 'rawDescription', op: 'regex', value: '(a+)+$' },
      actions: category('a'),
    })
    expect(result.success).toBe(false)
  })
})
