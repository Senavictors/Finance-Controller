import { z } from 'zod'
import { localDateSchema } from '@/lib/dates'
import { maxValueMessage } from '@/lib/money'
import { MAX_INSTALLMENTS } from '@/server/modules/cards'

const id = z.string().min(1).max(64)

const draftShape = z.object({
  clientRequestId: z.uuid('Identificador da captura deve ser um UUID'),
  kind: z.enum(['EXPENSE', 'INCOME', 'TRANSFER']),
  isRefund: z.boolean().default(false),
  amountCents: z.number().int().positive().max(2_000_000_000, maxValueMessage(2_000_000_000)),
  installments: z
    .object({ count: z.number().int().min(2).max(MAX_INSTALLMENTS) })
    .nullable()
    .default(null),
  description: z.string().trim().min(1).max(120),
  accountId: id,
  toAccountId: id.nullable().default(null),
  categoryId: id.nullable().default(null),
  date: localDateSchema(),
  tags: z.array(z.string().max(32)).max(10).default([]),
  source: z.enum(['QUICKADD', 'BOT', 'MANUAL']).default('QUICKADD'),
  rawText: z.string().max(500).optional(),
  userLockedFields: z.array(z.enum(['categoryId', 'accountId', 'amount', 'date'])).default([]),
})

function checkShape(
  value: { kind: string; isRefund: boolean; accountId: string; toAccountId: string | null },
  ctx: z.RefinementCtx,
) {
  const issue = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message })
  if (value.kind === 'TRANSFER') {
    if (!value.toAccountId) issue('toAccountId', 'Informe a conta de destino')
    else if (value.toAccountId === value.accountId) {
      issue('toAccountId', 'O destino deve ser diferente da origem')
    }
  }
  if (value.isRefund && value.kind !== 'INCOME') issue('isRefund', 'Estorno é sempre uma entrada')
}

export const createFromDraftSchema = draftShape.superRefine(checkShape)

/** Aceita o mesmo corpo da criação; identificador e descrição são dispensáveis. */
export const previewDraftSchema = draftShape
  .partial({ clientRequestId: true, description: true })
  .superRefine(checkShape)

export const undoCaptureSchema = z.object({
  undoToken: z.uuid('Token inválido'),
})
