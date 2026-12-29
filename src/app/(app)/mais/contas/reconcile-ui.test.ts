import { describe, expect, it } from 'vitest'

import type { ReconciliationPreview } from '@/server/modules/ledger'

import {
  buildReconcileBody,
  describeHistory,
  emptyReconcileForm,
  isAmountTyped,
  signedBankBalance,
  summarizePreview,
} from './reconcile-ui'

const today = '2026-10-05'
const form = { ...emptyReconcileForm(today), cents: 100000, typed: true }

const preview = (patch: Partial<ReconciliationPreview> = {}): ReconciliationPreview => ({
  status: 'MISMATCH',
  before: 100000,
  current: 100000,
  bankBalance: 98500,
  difference: -1500,
  existingAdjustment: null,
  pendingUntilDate: 0,
  ...patch,
})

// `formatAmountText` usa espaço não separável.
const plain = (text: string | null) => text?.replace(/\u00a0/g, ' ')

describe('sinal e corpo', () => {
  it('cartão vira dívida; conta segue o seletor; zero não vira -0', () => {
    expect(signedBankBalance('CREDIT_CARD', 45000, false)).toBe(-45000)
    expect(signedBankBalance('CHECKING', 45000, false)).toBe(45000)
    expect(signedBankBalance('CHECKING', 45000, true)).toBe(-45000)
    expect(Object.is(signedBankBalance('CREDIT_CARD', 0, false), 0)).toBe(true)
  })

  it('exige valor digitado e data não futura', () => {
    expect(buildReconcileBody('CHECKING', form, today)).toEqual({
      asOfDate: today,
      bankBalance: 100000,
    })
    expect(buildReconcileBody('CHECKING', emptyReconcileForm(today), today)).toBeNull()
    expect(buildReconcileBody('CHECKING', { ...form, date: '2026-10-06' }, today)).toBeNull()
    expect(buildReconcileBody('CHECKING', { ...form, date: '' }, today)).toBeNull()
    expect(buildReconcileBody('CHECKING', { ...form, cents: 0 }, today)?.bankBalance).toBe(0)
  })
})

describe('campo de valor', () => {
  it('apagado não é zero (Conferir desabilitado); zero explícito vale', () => {
    const cleared = { ...form, cents: 0, typed: isAmountTyped('') }
    expect(buildReconcileBody('CHECKING', cleared, today)).toBeNull()
    const zero = { ...form, cents: 0, typed: isAmountTyped('0') }
    expect(buildReconcileBody('CHECKING', zero, today)?.bankBalance).toBe(0)
  })

  it('texto ilegível não vira saldo zero', () => {
    for (const raw of [
      'abc',
      '.',
      ',',
      '1,234.56',
      '12,50,',
      '.234,56',
      '1,505',
      '1.5000',
      '   ',
    ]) {
      expect(isAmountTyped(raw)).toBe(false)
    }
    expect(isAmountTyped('R$ 0,00')).toBe(true)
  })
})

describe('summarizePreview', () => {
  it('com diferença pede confirmação', () => {
    const summary = summarizePreview(preview())
    expect(summary).toMatchObject({
      appBalance: 100000,
      gap: -1500,
      tone: 'pend',
      needsConfirmation: true,
      replaceText: null,
      pendingText: null,
    })
    expect(plain(summary.actionLabel)).toBe('Registrar ajuste de -R$ 15,00')
  })

  it('sem diferença registra em um toque', () => {
    expect(
      summarizePreview(preview({ bankBalance: 100000, difference: 0, status: 'MATCHED' })),
    ).toMatchObject({
      gap: 0,
      tone: 'in',
      needsConfirmation: false,
      actionLabel: 'Registrar conferência',
    })
  })

  it('com ajuste anterior, compara com o saldo atual e diz o que será substituído', () => {
    const existingAdjustment = { transactionId: 't1', amount: -1500 }
    const same = summarizePreview(preview({ current: 98500, existingAdjustment }))
    expect(same).toMatchObject({ appBalance: 98500, gap: 0, tone: 'in', replaceText: null })

    const other = summarizePreview(
      preview({ current: 98500, bankBalance: 101000, difference: 1000, existingAdjustment }),
    )
    expect(plain(other.actionLabel)).toBe('Registrar ajuste de +R$ 25,00')
    expect(plain(other.replaceText)).toBe('O ajuste desta data passa de -R$ 15,00 para +R$ 10,00.')

    const removed = summarizePreview(
      preview({ current: 98500, bankBalance: 100000, difference: 0, existingAdjustment }),
    )
    expect(plain(removed.replaceText)).toBe('O ajuste desta data (-R$ 15,00) será removido.')
    expect(removed).toMatchObject({
      actionLabel: 'Remover ajuste',
      confirmLabel: 'Confirmar remoção',
      needsConfirmation: true,
    })
    expect(other.confirmLabel).toBe('Confirmar ajuste')
  })

  it('avisa sobre pendentes e previstos', () => {
    expect(plain(summarizePreview(preview({ pendingUntilDate: -700 })).pendingText)).toContain(
      '-R$ 7,00',
    )
  })
})

describe('describeHistory', () => {
  it('data brasileira, resultado e valores', () => {
    const item = describeHistory({
      asOfDate: '2026-10-01',
      status: 'ADJUSTED',
      ledgerBalance: 100000,
      bankBalance: 98500,
      difference: -1500,
    })
    expect(item.title).toBe('01/10/2026 · Com ajuste')
    expect(plain(item.detail)).toBe('Antes R$ 1.000,00 · Informado R$ 985,00 · Diferença -R$ 15,00')
  })
})
