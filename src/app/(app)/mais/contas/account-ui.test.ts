import { describe, expect, it, vi } from 'vitest'

import {
  EMPTY_FORM,
  billingDaysChanged,
  buildCreateBody,
  buildPatchBody,
  rebuildMessage,
  rebuildStatements,
  canRebuildStatements,
  saveAccountEdit,
  summarizeUsage,
  typeLabel,
  type AccountFormState,
} from './account-ui'

const nbsp = /[\s ]+/g
const norm = (text: string | null) => text?.replace(nbsp, ' ') ?? null

describe('summarizeUsage', () => {
  it('cheque especial dentro do limite usa o tom pend', () => {
    const summary = summarizeUsage({
      usage: { kind: 'OVERDRAFT', limit: 100000, used: 20000, available: 80000, excess: 0 },
    })
    expect(summary?.ratio).toBeCloseTo(0.2)
    expect(summary?.tone).toBe('pend')
    expect(norm(summary!.text)).toBe('Usando R$ 200,00 do cheque especial (limite R$ 1.000,00)')
    expect(summary?.excessText).toBeNull()
  })

  it('exatamente 80% ainda é pend; acima de 80% vira out', () => {
    const at = (used: number) =>
      summarizeUsage({
        usage: { kind: 'OVERDRAFT', limit: 100000, used, available: 100000 - used, excess: 0 },
      })
    expect(at(80000)?.tone).toBe('pend')
    expect(at(80001)?.tone).toBe('out')
  })

  it('excedente destaca em out e informa o valor', () => {
    const summary = summarizeUsage({
      usage: { kind: 'OVERDRAFT', limit: 100000, used: 100000, available: 0, excess: 5000 },
    })
    expect(summary?.tone).toBe('out')
    expect(summary?.ratio).toBe(1)
    expect(norm(summary!.excessText)).toBe('Excedeu o limite em R$ 50,00')
  })

  it('cartão: texto do limite do cartão', () => {
    const summary = summarizeUsage({
      usage: { kind: 'CREDIT', limit: 500000, used: 150000, available: 350000, excess: 0 },
    })
    expect(norm(summary!.text)).toBe('Usando R$ 1.500,00 do limite do cartão (limite R$ 5.000,00)')
  })

  it('sem limite a mostrar: null; saldo negativo sem limite: ratio cheio e aviso', () => {
    expect(
      summarizeUsage({ usage: { kind: 'NONE', limit: 0, used: 0, available: 0, excess: 0 } }),
    ).toBeNull()
    expect(
      summarizeUsage({ usage: { kind: 'OVERDRAFT', limit: 0, used: 0, available: 0, excess: 0 } }),
    ).toBeNull()
    const negative = summarizeUsage({
      usage: { kind: 'OVERDRAFT', limit: 0, used: 0, available: 0, excess: 3000 },
    })
    expect(negative?.ratio).toBe(1)
    expect(negative?.tone).toBe('out')
    expect(negative?.text).toContain('sem cheque especial')
  })
})

describe('corpos de requisição', () => {
  const form = (patch: Partial<AccountFormState>): AccountFormState => ({
    ...EMPTY_FORM,
    name: 'Conta Exemplo',
    ...patch,
  })

  it('conta corrente: limite de cheque especial e saldo inicial com o sinal escolhido', () => {
    expect(
      buildCreateBody(form({ overdraftCents: 100000, openingCents: 20000, openingNegative: true })),
    ).toEqual({
      name: 'Conta Exemplo',
      type: 'CHECKING',
      overdraftLimit: 100000,
      openingBalance: -20000,
    })
  })

  it('saldo inicial zero não é enviado; emissor só quando escolhido', () => {
    const body = buildCreateBody(form({ type: 'SAVINGS', issuerKey: 'nubank' }))
    expect(body).toEqual({ name: 'Conta Exemplo', type: 'SAVINGS', issuerKey: 'nubank' })
  })

  it('cartão: limite, dias, bandeira e dívida atual negativa; sem overdraft', () => {
    expect(
      buildCreateBody(
        form({
          name: 'Cartão Exemplo',
          type: 'CREDIT_CARD',
          creditCents: 500000,
          closingDay: '10',
          dueDay: '17',
          networkKey: 'visa',
          openingCents: 150000,
        }),
      ),
    ).toEqual({
      name: 'Cartão Exemplo',
      type: 'CREDIT_CARD',
      creditLimit: 500000,
      closingDay: 10,
      dueDay: 17,
      networkKey: 'visa',
      openingBalance: -150000,
    })
  })

  it('cartão com campos vazios deixa a API devolver os erros por campo', () => {
    const body = buildCreateBody(form({ type: 'CREDIT_CARD' }))
    expect(body).toEqual({ name: 'Conta Exemplo', type: 'CREDIT_CARD' })
  })

  it('dia inválido digitado segue como número para a API recusar', () => {
    const body = buildCreateBody(form({ type: 'CREDIT_CARD', dueDay: '32' }))
    expect(body.dueDay).toBe(32)
  })

  it('patch: só envia type se mudou e limpa emissor com null', () => {
    const same = buildPatchBody(form({ overdraftCents: 5000 }), { type: 'CHECKING' })
    expect(same).toEqual({ name: 'Conta Exemplo', issuerKey: null, overdraftLimit: 5000 })
    const changed = buildPatchBody(form({ type: 'SAVINGS' }), { type: 'CHECKING' })
    expect(changed).toMatchObject({ type: 'SAVINGS' })
    expect(changed).not.toHaveProperty('overdraftLimit')
  })

  it('typeLabel', () => {
    expect(typeLabel('BUSINESS')).toBe('Conta PJ')
  })
})

describe('recálculo de faturas ao mudar os dias do cartão', () => {
  const card = { id: 'card-1', type: 'CREDIT_CARD', closingDay: 1, dueDay: 10 } as const
  const form = (patch: Partial<AccountFormState> = {}): AccountFormState => ({
    ...EMPTY_FORM,
    name: 'Cartão Exemplo',
    type: 'CREDIT_CARD',
    creditCents: 500000,
    closingDay: '1',
    dueDay: '10',
    ...patch,
  })
  const ok = { ok: true as const, data: { moved: 3 } }
  const fail = { ok: false as const, status: 500, error: 'Erro interno.' }
  const urls = (call: ReturnType<typeof vi.fn>) => call.mock.calls.map(([m, u]) => `${m} ${u}`)

  it('a escolha aparece só quando um dia válido difere do salvo', () => {
    expect(billingDaysChanged(form(), card)).toBe(false)
    expect(billingDaysChanged(form({ closingDay: ' 01 ' }), card)).toBe(false)
    expect(billingDaysChanged(form({ closingDay: '25' }), card)).toBe(true)
    expect(billingDaysChanged(form({ dueDay: '5' }), card)).toBe(true)
    expect(billingDaysChanged(form({ dueDay: '' }), card)).toBe(false)
    expect(billingDaysChanged(form({ dueDay: '32' }), card)).toBe(false)
    expect(billingDaysChanged(form({ dueDay: '5' }), null)).toBe(false)
    expect(billingDaysChanged(form({ dueDay: '5' }), { ...card, type: 'CHECKING' })).toBe(false)
  })

  it('"Faturas em aberto": PATCH e depois o recálculo, com o resultado na mensagem', async () => {
    const call = vi.fn().mockResolvedValue(ok)
    const result = await saveAccountEdit(call, card, form({ closingDay: '25' }), 'open')
    expect(urls(call)).toEqual([
      'PATCH /api/accounts/card-1',
      'POST /api/cards/card-1/statements/rebuild',
    ])
    expect(result).toEqual({
      ok: true,
      tone: 'success',
      message: 'Conta atualizada. Faturas recalculadas: 3 lançamentos mudaram de fatura.',
    })
  })

  it('"Só as próximas" ou dias iguais: só o PATCH', async () => {
    for (const [patch, choice] of [
      [{ closingDay: '25' }, 'next'],
      [{}, 'open'],
    ] as const) {
      const call = vi.fn().mockResolvedValue(ok)
      const result = await saveAccountEdit(call, card, form(patch), choice)
      expect(urls(call)).toEqual(['PATCH /api/accounts/card-1'])
      expect(result).toEqual({ ok: true, tone: 'success', message: 'Conta atualizada.' })
    }
  })

  it('PATCH recusado não recalcula; recálculo recusado mantém a conta salva e avisa', async () => {
    const refused = vi.fn().mockResolvedValue(fail)
    expect(await saveAccountEdit(refused, card, form({ dueDay: '5' }), 'open')).toEqual(fail)
    expect(refused).toHaveBeenCalledTimes(1)

    const partial = vi.fn().mockResolvedValueOnce(ok).mockResolvedValueOnce(fail)
    expect(await saveAccountEdit(partial, card, form({ dueDay: '5' }), 'open')).toEqual({
      ok: true,
      tone: 'error',
      message: 'Conta atualizada, mas o recálculo das faturas falhou: Erro interno.',
    })
  })

  it('singular e zero', () => {
    expect(rebuildMessage(1)).toContain('1 lançamento mudou de fatura.')
    expect(rebuildMessage(0)).toContain('0 lançamentos mudaram de fatura.')
  })

  it('informa os pulados só quando há', () => {
    expect(rebuildMessage(2, 0)).toBe('Faturas recalculadas: 2 lançamentos mudaram de fatura.')
    expect(rebuildMessage(2, 1)).toContain('1 lançamento ficou na fatura já paga.')
    expect(rebuildMessage(0, 4)).toContain('4 lançamentos ficaram na fatura já paga.')
  })

  it('ação "Recalcular faturas": chama a rota e decide o tom', async () => {
    const call = vi.fn().mockResolvedValue({ ok: true, data: { moved: 1, skipped: 2 } })
    expect(await rebuildStatements(call, 'card-1')).toEqual({
      tone: 'success',
      message:
        'Faturas recalculadas: 1 lançamento mudou de fatura. 2 lançamentos ficaram na fatura já paga.',
    })
    expect(urls(call)).toEqual(['POST /api/cards/card-1/statements/rebuild'])
    expect(await rebuildStatements(vi.fn().mockResolvedValue(fail), 'card-1')).toEqual({
      tone: 'error',
      message: 'O recálculo das faturas falhou: Erro interno.',
    })
  })

  it('a ação só aparece em cartão ativo com os dois dias', () => {
    const active = { ...card, isArchived: false }
    expect(canRebuildStatements(active)).toBe(true)
    expect(canRebuildStatements({ ...active, isArchived: true })).toBe(false)
    expect(canRebuildStatements({ ...active, dueDay: null })).toBe(false)
    expect(canRebuildStatements({ ...active, type: 'CHECKING' })).toBe(false)
  })
})
