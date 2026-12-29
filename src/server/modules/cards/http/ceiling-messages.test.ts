import { describe, expect, it } from 'vitest'
import { createLoanSchema, simulateQuerySchema } from '@/server/modules/debts/http/schemas'
import { confirmIncomeSchema, meiProfileSchema } from '@/server/modules/income/http/schemas'
import { advanceSchema, refundSchema } from './schemas'

const OVER = 2_000_000_001
const LIMIT = 'Valor máximo: R$ 20.000.000,00'

describe('mensagens de teto de cartões, dívidas e renda', () => {
  it.each([
    ['estorno', refundSchema, { amount: OVER, date: '2026-10-05' }, 'amount'],
    [
      'desconto da antecipação',
      advanceSchema,
      { installmentNumbers: [2], date: '2026-10-05', discountAmount: OVER },
      'discountAmount',
    ],
    [
      'principal da dívida',
      createLoanSchema,
      { kind: 'PERSONAL', name: 'Contrato Exemplo', principalCents: OVER },
      'principalCents',
    ],
    ['simulação', simulateQuerySchema, { lumpSum: OVER }, 'lumpSum'],
    ['renda confirmada', confirmIncomeSchema, { receivedAmount: OVER }, 'receivedAmount'],
    ['perfil MEI', meiProfileSchema, { dasAmountCents: OVER }, 'dasAmountCents'],
  ])('%s traz o limite', (_name, schema, input, field) => {
    const result = schema.safeParse(input)
    const issue = result.error?.issues.find((item) => item.path.join('.') === field)
    expect(issue?.message).toBe(LIMIT)
  })
})
