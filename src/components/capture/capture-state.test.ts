import { describe, expect, it } from 'vitest'

import type { MerchantMemory } from '@/server/modules/merchants/domain/types'

import {
  captureReducer,
  dateLabel,
  deriveView,
  DRAFT_KEY,
  DRAFT_TTL_MS,
  initialState,
  readDraft,
  resolveRequest,
  savedMessage,
  setInstallments,
  writeDraft,
  type CaptureContext,
  type CaptureState,
  type CaptureView,
  type Locks,
} from './capture-state'

const NBSP = String.fromCharCode(160)
const TODAY = '2026-03-10'

const account = (id: string, name: string, type = 'CHECKING') => ({
  id,
  name,
  type,
  issuerKey: null,
  cardConfigured: type === 'CREDIT_CARD',
})

const category = (id: string, name: string, type: 'INCOME' | 'EXPENSE' = 'EXPENSE') => ({
  id,
  name,
  type,
  icon: null,
  colorKey: null,
  parentId: null,
})

const context: CaptureContext = {
  today: TODAY,
  maxInstallments: 24,
  accounts: [
    account('a-azul', 'Azul'),
    account('nu', 'Nubank'),
    account('pj', 'Empresa', 'BUSINESS'),
    account('card', 'Roxo', 'CREDIT_CARD'),
  ],
  categories: [
    category('food', 'Mercado'),
    category('fun', 'Lazer'),
    category('pay', 'Salário', 'INCOME'),
  ],
  defaultAccountId: 'pj',
}

const memory: MerchantMemory = {
  id: 'm1',
  key: 'mercado',
  name: 'Mercado',
  defaultCategoryId: 'food',
  recentCategoryIds: ['food', 'food', 'food'],
  accountUsage: [{ accountId: 'nu', count: 3, lastUsedAt: '2026-03-01' }],
  nature: null,
}

const state = (text: string, locks: Locks = {}): CaptureState => ({ ...initialState, text, locks })
const view = (text: string, locks: Locks = {}, merchants = [memory]): CaptureView =>
  deriveView(state(text, locks), context, merchants)
const label = (result: CaptureView, key: string) =>
  result.chips.find((chip) => chip.key === key)?.label

describe('chips do rascunho', () => {
  it('mercado 45,90 nubank ontem', () => {
    const result = view('mercado 45,90 nubank ontem')
    expect(label(result, 'type')).toBe('Despesa')
    expect(label(result, 'amount')).toBe(`R$${NBSP}45,90`)
    expect(label(result, 'account')).toBe('Nubank')
    expect(label(result, 'date')).toBe('Ontem')
    expect(result.canSave).toBe(true)
  })

  it('categoria sugerida pela memória aparece com o motivo', () => {
    const result = view('mercado 45,90 nubank')
    expect(label(result, 'category')).toBe('Mercado')
    expect(result.reasons.join(' ')).toContain('nas últimas 3 vezes')
  })

  it('categoria travada não é sobrescrita e destravar volta à sugestão', () => {
    let current = captureReducer(state('mercado 45,90'), {
      type: 'lock',
      patch: { categoryId: 'fun' },
    })
    current = captureReducer(current, { type: 'text', text: 'mercado 45,90 nubank ontem' })
    const locked = deriveView(current, context, [memory])
    expect(label(locked, 'category')).toBe('Lazer')
    expect(locked.chips.find((chip) => chip.key === 'category')?.locked).toBe(true)
    expect(locked.body?.userLockedFields).toEqual(['categoryId'])

    current = captureReducer(current, { type: 'unlock', key: 'categoryId' })
    const unlocked = deriveView(current, context, [memory])
    expect(label(unlocked, 'category')).toBe('Mercado')
    expect(unlocked.body?.userLockedFields).toEqual([])
  })

  it('"Sem categoria" escolhida de propósito também trava', () => {
    expect(view('mercado 45,90', { categoryId: null }).categoryId).toBeNull()
  })

  it('categoria travada de despesa deixa de valer quando vira entrada', () => {
    const result = view('mercado 45,90', { categoryId: 'fun', type: 'INCOME' })
    expect(result.categoryId).toBeNull()
    expect(result.body?.userLockedFields).not.toContain('categoryId')
  })

  it('conta do texto vence a sugestão', () => {
    const result = view('mercado 45,90 azul')
    expect(result.accountId).toBe('a-azul')
    expect(result.reasons.join(' ')).not.toContain('Conta mais usada')
  })

  it('sem conta no texto usa a sugestão, depois a última usada, nunca a alfabética', () => {
    const suggested = view('mercado 45,90')
    expect(suggested.accountId).toBe('nu')
    expect(suggested.reasons.join(' ')).toContain('Conta mais usada')
    expect(view('padaria 45,90').accountId).toBe('pj')

    const nothing = deriveView(state('padaria 45,90'), { ...context, defaultAccountId: null }, [])
    expect(nothing.accountId).toBeNull()
    expect(label(nothing, 'account')).toBe('Conta?')
  })

  it('apelido ambíguo não é resolvido por sugestão', () => {
    const twins = {
      ...context,
      accounts: [account('x', 'Dupla'), account('y', 'Dupla')],
      defaultAccountId: 'x',
    }
    const result = deriveView(state('padaria 45,90 dupla'), twins, [])
    expect(result.accountId).toBeNull()
    expect(result.warnings.join(' ')).toContain('Mais de uma conta')
  })

  it('faltantes desabilitam salvar', () => {
    for (const text of ['mercado nubank', '45,90 nubank', '']) {
      const result = view(text)
      expect(result.canSave).toBe(false)
      expect(result.body).toBeNull()
    }
    expect(label(view('mercado nubank'), 'amount')).toBe('Valor?')
    expect(view('45,90 nubank').warnings.join(' ')).toContain('descrição')
  })

  it('moeda estrangeira deixa o valor faltando, com aviso', () => {
    const result = view('livro us$ 20 nubank')
    expect(result.amountCents).toBeNull()
    expect(result.missing).toContain('amount')
    expect(result.warnings.join(' ')).toContain('Moeda estrangeira')

    const typed = view('livro us$ 20 nubank', { amountCents: 11000 })
    expect(typed.canSave).toBe(true)
    expect(typed.warnings).toEqual([])
  })

  it('avisa mais de um valor, data futura e mesma conta', () => {
    expect(view('mercado 45,90 12,00 nubank').warnings).toContain(
      `Achei mais de um valor; usei R$${NBSP}45,90`,
    )
    expect(view('mercado 45,90 nubank amanhã').warnings).toContain(
      'Data futura: entra como previsto',
    )
    const same = view('transferência 45,90 nubank para nubank')
    expect(same.warnings).toContain('Origem e destino são a mesma conta')
    expect(same.canSave).toBe(false)
  })

  it('rótulo de data', () => {
    expect(dateLabel(TODAY, TODAY)).toBe('Hoje')
    expect(dateLabel('2026-03-09', TODAY)).toBe('Ontem')
    expect(dateLabel('2026-02-28', TODAY)).toBe('28/02')
    expect(dateLabel('2025-12-31', TODAY)).toBe('31/12/2025')
    expect(dateLabel('2026-02-28', '2026-03-01')).toBe('Ontem')
  })
})

describe('cartão e parcelas', () => {
  it('preset 10x reescreve o texto', () => {
    expect(setInstallments('tv 2400 roxo', 10, context)).toBe('tv 2400 roxo 10x')
  })

  it('trocar de 3x para 10x não duplica, e à vista remove', () => {
    expect(setInstallments('tv 2400 3x roxo', 10, context)).toBe('tv 2400 roxo 10x')
    expect(setInstallments('tv 2400 em 3 vezes roxo', 1, context)).toBe('tv 2400 roxo')
  })

  it('"10x de 240" mantém o total ao trocar o preset', () => {
    const next = setInstallments('tv 10x de 240 roxo', 3, context)
    expect(next).toBe('tv 2400,00 roxo 3x')
    expect(view(next).amountCents).toBe(240_000)
  })

  it('o chip de parcelas só existe em cartão', () => {
    expect(label(view('tv 2400 10x roxo'), 'installments')).toBe('10x')
    expect(label(view('tv 2400 nubank'), 'installments')).toBeUndefined()
  })

  it('parcelamento fora do cartão não é descartado em silêncio', () => {
    const result = view('tv 2400 10x nubank')
    expect(result.canSave).toBe(false)
    expect(result.warnings.join(' ')).toContain('Parcelamento só em cartão')
  })

  it('pede preview só com despesa em cartão configurado', () => {
    expect(view('tv 2400 10x roxo').preview).toEqual({
      kind: 'EXPENSE',
      isRefund: false,
      amountCents: 240_000,
      installments: { count: 10 },
      accountId: 'card',
      date: TODAY,
    })
    expect(view('tv 2400 nubank').preview).toBeNull()

    const unset = {
      ...context,
      accounts: [{ ...account('card', 'Roxo', 'CREDIT_CARD'), cardConfigured: false }],
    }
    const result = deriveView(state('tv 2400 roxo'), unset, [])
    expect(result.cardNotConfigured).toBe(true)
    expect(result.canSave).toBe(false)
    expect(result.preview).toBeNull()
  })
})

describe('corpo do POST', () => {
  it('centavos inteiros, data ISO e campos travados', () => {
    const result = view('mercado 45,90 ontem #casa', { accountId: 'a-azul', date: '2026-03-01' })
    expect(result.body).toEqual({
      kind: 'EXPENSE',
      isRefund: false,
      amountCents: 4590,
      installments: null,
      description: 'mercado',
      accountId: 'a-azul',
      toAccountId: null,
      categoryId: 'food',
      date: '2026-03-01',
      tags: ['casa'],
      source: 'QUICKADD',
      rawText: 'mercado 45,90 ontem #casa',
      userLockedFields: ['accountId', 'date'],
    })
  })

  it('estorno é entrada com isRefund', () => {
    const result = view('estorno mercado 45,90 nubank')
    expect(label(result, 'type')).toBe('Estorno')
    expect(result.body).toMatchObject({ kind: 'INCOME', isRefund: true })
  })

  it('transferência leva o destino e não leva categoria', () => {
    const result = view('transferência reserva 500 empresa para nubank')
    expect(result.body).toMatchObject({
      kind: 'TRANSFER',
      accountId: 'pj',
      toAccountId: 'nu',
      categoryId: null,
    })
    expect(label(result, 'toAccount')).toBe('Para Nubank')
    expect(label(result, 'category')).toBeUndefined()
  })

  it('transferência sem descrição no texto é salva como "Transferência"', () => {
    const result = view('transf 500 empresa para nubank')
    expect(result.missing).toEqual([])
    expect(result.canSave).toBe(true)
    expect(result.body).toMatchObject({
      kind: 'TRANSFER',
      description: 'Transferência',
      amountCents: 50000,
      accountId: 'pj',
      toAccountId: 'nu',
    })
  })

  it('transferência sem destino pede "Para?"', () => {
    const result = view('reserva 500 empresa', { type: 'TRANSFER' })
    expect(label(result, 'toAccount')).toBe('Para?')
    expect(result.canSave).toBe(false)
  })

  it('mensagem de sucesso', () => {
    expect(savedMessage({ description: 'mercado', amountCents: 4590 })).toBe(
      `Salvo · mercado R$${NBSP}45,90`,
    )
  })
})

describe('salvar e outro', () => {
  it('limpa o texto e mantém conta e data travadas', () => {
    const next = captureReducer(state('mercado 45,90 nubank ontem'), {
      type: 'saved',
      keep: true,
      accountId: 'nu',
      date: '2026-03-09',
    })
    expect(next.text).toBe('')
    expect(next.locks).toEqual({ accountId: 'nu', date: '2026-03-09' })
    expect(next.request).toBeNull()

    const following = deriveView({ ...next, text: 'padaria 8' }, context, [])
    expect(following.accountId).toBe('nu')
    expect(following.date).toBe('2026-03-09')
  })

  it('avisa quando o texto cita outra conta ou data que a travada', () => {
    const locks = { accountId: 'nu', date: '2026-03-09' }
    const result = view('padaria 8 azul hoje', locks)
    expect(result.accountId).toBe('nu')
    expect(result.warnings).toContain('O texto cita Azul, mas a conta está travada em Nubank')
    expect(result.warnings).toContain('O texto cita 10/03, mas a data está travada: Ontem')
    expect(view('padaria 8 nubank ontem', locks).warnings).toEqual([])
  })

  it('"Salvar" limpa tudo', () => {
    const next = captureReducer(state('x', { accountId: 'nu' }), {
      type: 'saved',
      keep: false,
      accountId: 'nu',
      date: TODAY,
    })
    expect(next.locks).toEqual({})
  })
})

describe('idempotência', () => {
  it('retry reutiliza o id; rascunho alterado gera outro', () => {
    let n = 0
    const createId = () => `id-${++n}`
    const first = view('mercado 45,90 nubank').signature!
    const request = resolveRequest(null, first, createId)
    expect(resolveRequest(request, first, createId).id).toBe('id-1')
    // Só espaço a mais: o lançamento é o mesmo.
    expect(view('mercado  45,90 nubank ').signature).toBe(first)

    const changed = view('mercado 46 nubank').signature!
    expect(resolveRequest(request, changed, createId).id).toBe('id-2')
  })
})

describe('rascunho em sessionStorage', () => {
  function fakeStorage() {
    const items = new Map<string, string>()
    const storage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    }
    return { items, get: () => storage }
  }

  it('recupera dentro de 5 minutos e descarta o expirado', () => {
    const storage = fakeStorage()
    writeDraft(storage.get, 'mercado 45', 1_000)
    expect(readDraft(storage.get, 1_000 + DRAFT_TTL_MS - 1)?.text).toBe('mercado 45')
    expect(readDraft(storage.get, 1_000 + DRAFT_TTL_MS)).toBeNull()
  })

  it('texto vazio apaga; JSON quebrado e storage indisponível não lançam', () => {
    const storage = fakeStorage()
    writeDraft(storage.get, 'a', 0)
    writeDraft(storage.get, '  ', 0)
    expect(storage.items.has(DRAFT_KEY)).toBe(false)
    storage.items.set(DRAFT_KEY, '{')
    expect(readDraft(storage.get, 0)).toBeNull()

    const broken = () => {
      throw new Error('SecurityError')
    }
    expect(() => writeDraft(broken, 'a', 0)).not.toThrow()
    expect(readDraft(broken, 0)).toBeNull()
  })

  it('ao reabrir, mesmo texto mantém travas; expirado zera', () => {
    const current = state('mercado', { accountId: 'nu' })
    const same = captureReducer(current, {
      type: 'restore',
      stored: { text: 'mercado', savedAt: 0 },
    })
    expect(same).toBe(current)
    expect(captureReducer(current, { type: 'restore', stored: null })).toEqual(initialState)
  })
})
