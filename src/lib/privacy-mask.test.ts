import { describe, expect, it } from 'vitest'

import { HIDDEN_LABEL, maskText, speakMasked } from '@/components/fc/privacy/mask'

describe('máscara de valores sem R$', () => {
  it('oculta números no formato monetário brasileiro', () => {
    expect(maskText('saldo 1.234,56 e 0,00.')).toBe('saldo •••• e ••••.')
    expect(speakMasked('ajuste -12,30')).toBe(`ajuste ${HIDDEN_LABEL}`)
  })

  it('preserva datas, parcelas, horários e percentuais seguem a própria máscara', () => {
    const text = 'sintetico 24/12 parcela 3/10 às 14:30, 1.000 itens'
    expect(maskText(text)).toBe(text)
    expect(maskText('subiu 12,50%')).toBe('subiu ••%')
  })
})
