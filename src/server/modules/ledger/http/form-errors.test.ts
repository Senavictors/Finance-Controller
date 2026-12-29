import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'

import { createAccountSchema } from '@/server/modules/accounts/http/schemas'
import { createGoalSchema } from '@/server/modules/goals/http/schemas'
import { mapErrorToHttp } from './error-response'
import { updateTransactionSchema } from './schemas'

import { placeErrors, ptMessage } from '@/lib/api-errors'

const LIMIT = 'Valor máximo: R$ 20.000.000,00'
const TOO_BIG = 9_999_999_999

/** Corpo 400 que a rota devolveria para esta entrada. */
function failure(parse: () => unknown) {
  try {
    parse()
  } catch (error) {
    expect(error).toBeInstanceOf(ZodError)
    return mapErrorToHttp(error).body
  }
  throw new Error('esperava erro')
}

describe('erros por campo', () => {
  it('valor acima do teto vai para o campo, em português e com o limite', () => {
    const body = failure(() => updateTransactionSchema.parse({ amount: TOO_BIG }))
    expect(body.error).toBe('Dados inválidos')
    expect(placeErrors(body, { amount: 'amount' })).toEqual({
      fields: { amount: LIMIT },
      message: null,
    })
  })

  it('saldo inicial, limite e cheque especial dizem o teto', () => {
    for (const field of ['openingBalance', 'creditLimit', 'overdraftLimit']) {
      const body = failure(() =>
        createAccountSchema.parse({ name: 'sintetico', type: 'CHECKING', [field]: TOO_BIG }),
      )
      expect(body.details?.[field]).toEqual([LIMIT])
    }
  })

  it('meta diz o teto', () => {
    const body = failure(() =>
      createGoalSchema.parse({ kind: 'RESERVE', name: 'sintetico', targetCents: TOO_BIG }),
    )
    expect(body.details?.targetCents).toEqual([LIMIT])
  })

  it('campo que a tela não mostra vai para o aviso geral', () => {
    const body = { error: 'Dados inválidos', details: { outro: ['Confira isto.'] } }
    expect(placeErrors(body, {})).toEqual({ fields: {}, message: 'Confira isto.' })
  })

  it('sem detalhes por campo, fica a mensagem da API', () => {
    const body = { error: 'Conta arquivada.' }
    expect(placeErrors(body, {})).toEqual({ fields: {}, message: 'Conta arquivada.' })
  })

  it('mensagem padrão do Zod não chega à tela em inglês', () => {
    expect(ptMessage('Too big: expected string to have <=80 characters')).toBe('Valor não aceito.')
    expect(ptMessage(LIMIT)).toBe(LIMIT)
  })
})
