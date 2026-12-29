import { z } from 'zod'
import { maxValueMessage } from '@/lib/money'
import { BUDGET_BUCKETS, MAX_BUDGET_CENTS } from '../domain/types'

/** Contrato HTTP do orçamento (Zod 4). Dinheiro em centavos inteiros. */

const cents = z
  .number({ message: 'Valor inválido' })
  .int('Use centavos inteiros')
  .min(0, 'O valor não pode ser negativo')
  .max(MAX_BUDGET_CENTS, maxValueMessage(MAX_BUDGET_CENTS))
const id = z.string().min(1).max(64)
/** Rejeita 11+ dígitos seguidos (ignorando separadores): CPF, CNPJ, conta, cartão. */
const label = z
  .string()
  .trim()
  .min(1, 'Informe o nome')
  .max(80)
  .refine((value) => !/\d{11,}/.test(value.replace(/[.\-/\s]/g, '')), {
    message: 'Não informe documentos ou números de conta no nome.',
  })

const hasField = (value: object) => Object.keys(value).length > 0
const EMPTY = 'Informe ao menos um campo'

export const upsertBudgetCycleSchema = z
  .object({
    flexCents: cents.optional(),
    cushionCents: cents.optional(),
    expectedIncomeCents: cents.nullable().optional(),
  })
  .strict()
  .refine(hasField, EMPTY)

export const createBudgetLineSchema = z
  .object({
    bucket: z.enum(BUDGET_BUCKETS),
    categoryId: id.nullish(),
    label,
    /** NON_MONTHLY: valor ANUAL. */
    plannedCents: cents,
  })
  .strict()

export const updateBudgetLineSchema = z
  .object({
    bucket: z.enum(BUDGET_BUCKETS).optional(),
    categoryId: id.nullable().optional(),
    label: label.optional(),
    plannedCents: cents.optional(),
  })
  .strict()
  .refine(hasField, EMPTY)

/** Query de `GET /api/available` (só lida fora de produção). */
export const availableQuerySchema = z.object({ date: z.iso.date().optional() })
