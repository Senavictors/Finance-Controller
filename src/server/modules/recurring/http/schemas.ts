import { z } from 'zod'
import { localDateSchema } from '@/lib/dates'
import { maxValueMessage } from '@/lib/money'
import { SERIES_KINDS } from '../domain/series'

const id = z.string().min(1).max(64)
/** `YYYY-MM-DD` estrito, mantido como texto (o domínio trabalha com strings). */
const isoDate = localDateSchema().transform((date) => date.toISOString().slice(0, 10))
const amount = z
  .number({ message: 'Valor inválido' })
  .int('O valor deve ser inteiro, em centavos')
  .min(1, 'O valor deve ser maior que zero')
  .max(2_000_000_000, maxValueMessage(2_000_000_000))
const dayOfMonth = z.union([z.number().int().min(1).max(31), z.literal('LAST')])

const fields = {
  name: z.string().trim().min(1, 'Nome obrigatório').max(255),
  accountId: id,
  toAccountId: id.nullable(),
  categoryId: id.nullable(),
  merchantId: id.nullable(),
  amount,
  amountTolerancePct: z.number().int().min(0).max(100),
  dayTolerance: z.number().int().min(0).max(30),
  rrule: z.string().min(1).max(500),
  dayOfMonth,
  dtstart: isoDate,
  until: isoDate.nullable(),
  autoConfirm: z.boolean(),
}

export const createSeriesSchema = z
  .object({
    kind: z.enum(SERIES_KINDS),
    name: fields.name,
    accountId: fields.accountId,
    toAccountId: fields.toAccountId.optional(),
    categoryId: fields.categoryId.optional(),
    merchantId: fields.merchantId.optional(),
    amount: fields.amount,
    amountTolerancePct: fields.amountTolerancePct.optional(),
    dayTolerance: fields.dayTolerance.optional(),
    rrule: fields.rrule.optional(),
    dayOfMonth: fields.dayOfMonth.optional(),
    dtstart: fields.dtstart,
    until: fields.until.optional(),
    autoConfirm: fields.autoConfirm.optional(),
    loanId: id.optional(),
  })
  .strict()

export const updateSeriesSchema = z
  .object({ ...fields, isActive: z.boolean() })
  .partial()
  .strict()

export const listSeriesQuerySchema = z.object({
  activeOnly: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
})

/** Dispensar ou desfazer a dispensa de uma sugestão. */
export const suggestionKeySchema = z.object({ chave: id })
