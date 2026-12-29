import { z } from 'zod'
import { localDateSchema } from '@/lib/dates'
import { maxValueMessage } from '@/lib/money'
import { MAX_GOAL_NAME } from '../domain/rules'
import { GOAL_KINDS, MAX_GOAL_CENTS } from '../domain/types'

/** Contrato HTTP de metas: centavos inteiros e datas `YYYY-MM-DD` (meio-dia UTC). */

const id = z.string().min(1).max(64)
const cents = z.number({ message: 'Valor inválido' }).int('Use centavos inteiros')
const positiveCents = cents
  .min(1, 'O valor deve ser maior que zero')
  .max(MAX_GOAL_CENTS, maxValueMessage(MAX_GOAL_CENTS))
const name = z.string().trim().min(1, 'Informe o nome').max(MAX_GOAL_NAME)
const notes = z.string().trim().max(500).nullish()

export const createGoalSchema = z
  .object({
    kind: z.enum(GOAL_KINDS),
    name,
    targetCents: positiveCents.optional(),
    targetDate: localDateSchema().nullish(),
    accountId: id.nullish(),
    loanId: id.nullish(),
    categoryId: id.nullish(),
    notes,
  })
  .strict()

export const updateGoalSchema = z
  .object({
    name: name.optional(),
    targetCents: positiveCents.optional(),
    targetDate: localDateSchema().nullish(),
    accountId: id.nullish(),
    loanId: id.optional(),
    categoryId: id.nullish(),
    notes,
  })
  .strict()

export const contributionSchema = z
  .object({
    amountCents: cents
      .min(-MAX_GOAL_CENTS, maxValueMessage(MAX_GOAL_CENTS))
      .max(MAX_GOAL_CENTS, maxValueMessage(MAX_GOAL_CENTS))
      .refine((value) => value !== 0, { message: 'O valor não pode ser zero' }),
    date: localDateSchema().optional(),
    linkTransfer: z.boolean().optional(),
    fromAccountId: id.optional(),
  })
  .strict()

export const purchaseSchema = z
  .object({
    accountId: id,
    amountCents: positiveCents.optional(),
    date: localDateSchema().optional(),
    installmentCount: z.number().int().min(1).max(24).optional(),
    categoryId: id.nullish(),
    /** Aceito por compatibilidade de captura; a idempotência é pelo estado da meta. */
    clientRequestId: z.string().min(1).max(100).optional(),
  })
  .strict()

export const reorderSchema = z.object({ orderedIds: z.array(id).max(200) }).strict()

export const listGoalsQuerySchema = z.object({
  kind: z.enum(GOAL_KINDS).optional(),
  includeArchived: z
    .enum(['true', 'false', '1', '0'])
    .transform((value) => value === 'true' || value === '1')
    .optional(),
})
