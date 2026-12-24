import { describe, expect, it } from 'vitest'

import { cleanBankDescription } from './clean-bank-description'
import { normalizeMerchantKey } from './normalize-merchant'

describe('cleanBankDescription', () => {
  it.each([
    ['PAG*IFOOD SAO PAULO BR', 'IFOOD', 'ifood'],
    ['MP*MERCADOLIVRE 03/10', 'MERCADOLIVRE', 'mercado livre'],
    ['DL*GOOGLE YOUTUBE PREMIUM', 'GOOGLE YOUTUBE PREMIUM', 'google youtube'],
    ['PAY UBER TRIP 12/09', 'UBER TRIP', 'uber'],
    ['UBER *TRIP', 'UBER TRIP', 'uber'],
    ['99 POP 12MAI', '99 POP', '99'],
    ['LOJA 21 CAMPINAS SP', 'LOJA 21', 'loja'],
    ['MERCADO EXEMPLO .SAO PAULO', 'MERCADO EXEMPLO', 'mercado exemplo'],
    ['NETFLIX.COM 05/10', 'NETFLIX', 'netflix'],
    ['PARC 03/10 LOJA EXEMPLO', 'LOJA EXEMPLO', 'loja exemplo'],
    ['Padaria Exemplo #1234', 'PADARIA EXEMPLO', 'padaria exemplo'],
    ['LOJA EXEMPLO *A1B2C3', 'LOJA EXEMPLO', 'loja exemplo'],
    ['PG *Farmácia Exemplo 12/05/2030', 'FARMACIA EXEMPLO', 'farmacia exemplo'],
    ['UBERLANDIA SUPERMERCADO', 'UBERLANDIA SUPERMERCADO', 'uberlandia supermercado'],
  ])('%s => %s', (raw, cleaned, key) => {
    const result = cleanBankDescription(raw)
    expect(result.cleaned).toBe(cleaned)
    expect(normalizeMerchantKey(result.cleaned)).toBe(key)
  })

  it('nunca esvazia', () => {
    expect(cleanBankDescription('PAG*').cleaned).toBe('PAG')
    expect(cleanBankDescription('SAO PAULO').cleaned).toBe('SAO PAULO')
  })

  it('informa o que foi removido e o nome de exibição', () => {
    const result = cleanBankDescription('PAG*LOJA EXEMPLO SAO PAULO BR 02/06')
    expect(result.display).toBe('Loja Exemplo')
    expect(result.stripped).toMatchObject({ prefix: 'PAG*', installment: '02/06' })
  })
})
