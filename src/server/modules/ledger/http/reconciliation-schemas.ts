import { z } from 'zod'
import { localDateSchema } from '@/lib/dates'
import { maxValueMessage } from '@/lib/money'
import { MAX_ABS_AMOUNT } from '../domain/types'

/** `GET /api/accounts/[id]/balance-as-of`. */
export const balanceAsOfQuerySchema = z
  .object({ date: localDateSchema('Informe a data no formato AAAA-MM-DD') })
  .strict()

/** `POST /api/accounts/[id]/reconciliations/undo`. */
export const undoReconciliationSchema = z
  .object({ reconciliationId: z.string().min(1, 'Informe a conferência.') })
  .strict()

/** `POST /api/accounts/[id]/suspects`. */
export const suspectsSchema = z
  .object({
    asOfDate: localDateSchema('Informe a data no formato AAAA-MM-DD'),
    bankBalance: z
      .number({ message: 'Informe o saldo em centavos.' })
      .int('O saldo deve ser inteiro, em centavos.')
      .min(-MAX_ABS_AMOUNT, maxValueMessage(MAX_ABS_AMOUNT))
      .max(MAX_ABS_AMOUNT, maxValueMessage(MAX_ABS_AMOUNT)),
  })
  .strict()

/** `POST /api/accounts/[id]/reconcile`. `bankBalance` é assinado (dívida negativa). */
export const reconcileSchema = z
  .object({
    asOfDate: localDateSchema('Informe a data no formato AAAA-MM-DD'),
    bankBalance: z
      .number({ message: 'Informe o saldo em centavos.' })
      .int('O saldo deve ser inteiro, em centavos.')
      .min(-MAX_ABS_AMOUNT, maxValueMessage(MAX_ABS_AMOUNT))
      .max(MAX_ABS_AMOUNT, maxValueMessage(MAX_ABS_AMOUNT)),
    createAdjustment: z.boolean({ message: 'Use true ou false.' }).optional(),
    note: z.string().trim().max(2000, 'Observação longa demais.').optional(),
  })
  .strict()
