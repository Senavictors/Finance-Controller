import { describe, expect, it } from 'vitest'

import { cardBrandOf, counterpartyBrand } from './card-payment'

const sent = (name: string) => `Transferência enviada pelo Pix - ${name}`

describe('contraparte que é o emissor do cartão', () => {
  it.each([
    ['NU PAGAMENTOS S.A.', 'nubank'],
    ['NU PAGAMENTOS - IP - agência sintética', 'nubank'],
    ['ITAU UNIBANCO S.A.', 'itau'],
    ['BANCO INTER S.A.', 'inter'],
    ['BANCO DO BRASIL SA', 'bb'],
  ])('%s', (name, brand) => {
    expect(counterpartyBrand(sent(name))).toBe(brand)
  })

  it('o banco de quem recebe, mais adiante na linha, não conta', () => {
    expect(counterpartyBrand(sent('sintetico pessoa - NU PAGAMENTOS'))).toBeNull()
  })

  it.each(['sintetico loja inter', 'Inter Sintetico Mercado', 'sintetico pessoa'])(
    'não confunde nome que só contém a marca: %s',
    (name) => {
      expect(counterpartyBrand(sent(name))).toBeNull()
    },
  )

  it('compra não é pagamento', () => {
    expect(counterpartyBrand('Compra no débito - NU PAGAMENTOS')).toBeNull()
  })

  it('a marca do cartão vem do emissor ou do nome', () => {
    expect(cardBrandOf({ name: 'sintetico', issuerKey: 'itau' })).toBe('itau')
    expect(cardBrandOf({ name: 'sintetico nubank' })).toBe('nubank')
  })
})
