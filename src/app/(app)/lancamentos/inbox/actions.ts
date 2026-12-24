'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { validateSession } from '@/server/auth'
import { LedgerError } from '@/server/modules/ledger'
import { ReviewError } from '@/server/modules/review'
import { getReviewService } from '@/server/modules/review/service'
import { RuleError } from '@/server/modules/rules'

export type ReviewActionResult = { ok: true; warning?: string } | { ok: false; error: string }

const id = z.string().min(1).max(64)
const resolveSchema = z.object({
  id,
  categoryId: id.optional(),
  acceptSuggestion: z.boolean().optional(),
  alwaysForMerchant: z.boolean().optional(),
})

async function run(fn: (userId: string) => Promise<unknown>): Promise<ReviewActionResult> {
  const session = await validateSession()
  if (!session) return { ok: false, error: 'Sua sessão expirou. Entre de novo.' }
  try {
    const value = (await fn(session.userId)) as { warning?: string | null }
    revalidatePath('/lancamentos', 'layout')
    return value.warning ? { ok: true, warning: value.warning } : { ok: true }
  } catch (error) {
    if (
      error instanceof ReviewError ||
      error instanceof LedgerError ||
      error instanceof RuleError
    ) {
      return { ok: false, error: error.message }
    }
    console.error('[inbox] ação falhou', (error as Error).name)
    return { ok: false, error: 'Não foi possível concluir. Tente novamente.' }
  }
}

export async function resolveReviewAction(input: unknown): Promise<ReviewActionResult> {
  return run(async (userId) => {
    const parsed = resolveSchema.parse(input)
    return getReviewService().resolveReviewItem(userId, parsed)
  })
}

export async function snoozeReviewAction(input: unknown): Promise<ReviewActionResult> {
  return run(async (userId) => {
    return getReviewService().snoozeReviewItem(userId, z.object({ id }).parse(input))
  })
}
