import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { Draft } from '@/server/modules/capture/domain'

import { computeMemory } from './compute-memory'
import { enrichDraft, type EnrichInput } from './enrich-draft'
import { normalizeMerchantKey } from './normalize-merchant'
import type { CategoryRef, MerchantHistoryEntry, MerchantMemory } from './types'

/** Casos de borda da revisão de QA (FC2-F2-02). */

const TODAY = '2026-12-23'

const categories: CategoryRef[] = [
  { id: 'del', name: 'Delivery', type: 'EXPENSE' },
  { id: 'sal', name: 'Salário', type: 'INCOME' },
]

const draft: Draft = {
  rawText: 'ifood 30',
  kind: 'EXPENSE',
  isRefund: false,
  amountCents: 3000,
  installments: null,
  description: 'ifood',
  account: null,
  toAccount: null,
  date: TODAY,
  dateSource: 'DEFAULT',
  tags: [],
  confidence: 1,
  missing: [],
  warnings: [],
  needsFallback: false,
  spans: [],
}

const memory = (patch: Partial<MerchantMemory>): MerchantMemory => ({
  id: 'm1',
  key: 'ifood',
  name: 'iFood',
  defaultCategoryId: null,
  recentCategoryIds: [],
  accountUsage: [],
  nature: null,
  ...patch,
})

const enrich = (input: Partial<EnrichInput>, patch: Partial<Draft> = {}) =>
  enrichDraft(
    { ...draft, ...patch },
    { memory: null, recentAccountId: null, categories, today: TODAY, ...input },
  )

const entry = (patch: Partial<MerchantHistoryEntry>): MerchantHistoryEntry => ({
  categoryId: 'del',
  accountId: 'a1',
  date: TODAY,
  kind: 'EXPENSE',
  isRefund: false,
  ...patch,
})

describe('enrichDraft, bordas', () => {
  it('3 recentes iguais e default de tipo incompatível com o kind: nada', () => {
    const result = enrich({
      memory: memory({ defaultCategoryId: 'sal', recentCategoryIds: ['sal', 'sal', 'sal'] }),
    })
    expect(result).toMatchObject({ categoryId: null, categorySource: null, alternatives: [] })
  })

  it('default e recentes apontando para categoria que não existe mais: nada', () => {
    const result = enrich({
      memory: memory({ defaultCategoryId: 'apagada', recentCategoryIds: ['apagada'] }),
    })
    expect(result).toMatchObject({ categoryId: null, alternatives: [] })
  })

  it('conta: 90 dias atrás entra, 91 não', () => {
    const at = (lastUsedAt: string) =>
      enrich({
        memory: memory({ accountUsage: [{ accountId: 'a9', count: 2, lastUsedAt }] }),
        recentAccountId: 'a1',
      }).accountSuggestion?.id
    expect(at('2026-09-24')).toBe('a9')
    expect(at('2026-09-23')).toBe('a1')
  })

  it('merchant desconhecido e sem conta recente: nenhuma sugestão', () => {
    expect(enrich({})).toMatchObject({ categoryId: null, accountSuggestion: null })
  })
})

describe('computeMemory, bordas', () => {
  it('histórico vazio', () => {
    expect(computeMemory([], TODAY)).toEqual({
      recentCategoryIds: [],
      defaultCategoryId: null,
      accountUsage: [],
    })
  })

  it('uso antigo ensina categoria, mas fora de 90 dias não ensina conta', () => {
    const result = computeMemory(
      [entry({ date: '2026-09-24' }), entry({ date: '2026-09-23' }), entry({ date: '2025-12-31' })],
      TODAY,
    )
    expect(result).toMatchObject({ defaultCategoryId: 'del', accountUsage: [{ count: 1 }] })
  })
})

describe('normalizeMerchantKey, bordas', () => {
  it.each([
    ['', ''],
    ['🍕', ''],
    ['de da do', ''],
    ['compra no débito', ''],
    ['compra no crédito', ''],
    ['pgto na padaria', 'padaria'],
    ['Uber Eats', 'uber eats'],
    ['Uber', 'uber'],
    ['posto shell', 'posto shell'],
    ['posto ipiranga', 'posto ipiranga'],
    ['123456', '123456'],
  ])('%j -> %j', (raw, key) => {
    expect(normalizeMerchantKey(raw)).toBe(key)
  })

  it('só as 2 primeiras palavras contam (colisão conhecida, RN-01)', () => {
    expect(normalizeMerchantKey('mercado sao jose')).toBe(normalizeMerchantKey('mercado sao joao'))
  })
})

describe('index.ts puro', () => {
  it('nenhum import de runtime alcançável toca banco, Prisma ou auth', () => {
    const root = resolve(__dirname, '../../../../..')
    const seen = new Set<string>()
    const forbidden: string[] = []
    const visit = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      const source = readFileSync(file, 'utf8')
      const statements = source.matchAll(
        /^(?:import|export)\s+(type\s+)?(?:[\w*\s{},]*?\sfrom\s+)?'([^']+)'/gm,
      )
      for (const [, typeOnly, specifier] of statements) {
        if (typeOnly) continue
        if (!/^[.@]/.test(specifier!) || /server\/(db|auth)|generated|service$/.test(specifier!)) {
          forbidden.push(specifier!)
          continue
        }
        const base = specifier!.startsWith('@/')
          ? resolve(root, 'src', specifier!.slice(2))
          : resolve(dirname(file), specifier!)
        let target = `${base}.ts`
        try {
          readFileSync(target)
        } catch {
          target = resolve(base, 'index.ts')
        }
        visit(target)
      }
    }
    visit(resolve(__dirname, '../index.ts'))
    expect(seen.size).toBeGreaterThan(8)
    expect(forbidden.filter((item) => !/merchants-service$/.test(item))).toEqual([])
  })
})
