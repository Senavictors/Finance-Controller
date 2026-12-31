'use server'

/** Ações do cartão de transporte (FC2-EX-37): sessão, Zod, caso de uso e mensagem segura. */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { validateSession } from '@/server/auth'
import { LedgerError } from '@/server/modules/ledger'
import {
  MAX_MARK_ITEMS,
  TransportError,
  markTransportPurpose,
  type MarkPurposeResult,
} from '@/server/modules/transport'
import { getTransportDeps } from '@/server/modules/transport/infra/default-deps'

export type TransportActionResult =
  | { ok: true; changed: MarkPurposeResult['changed'] }
  | { ok: false; error: string }

const markSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        purpose: z.enum(['WORK', 'PERSONAL']).nullable(),
      }),
    )
    .min(1)
    .max(MAX_MARK_ITEMS),
})

/**
 * Marca um item ou um lote, tudo ou nada. Desfazer é a mesma ação, com `changed` da resposta:
 * `items: changed.map(({ id, previous }) => ({ id, purpose: previous }))`.
 */
export async function markTransportPurposeAction(input: unknown): Promise<TransportActionResult> {
  const session = await validateSession()
  if (!session) return { ok: false, error: 'Sua sessão expirou. Entre de novo.' }
  const parsed = markSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Marcação inválida. Atualize a tela.' }
  try {
    const { changed } = await markTransportPurpose(session.userId, parsed.data, getTransportDeps())
    revalidatePath('/hoje')
    return { ok: true, changed }
  } catch (error) {
    if (error instanceof TransportError || error instanceof LedgerError) {
      return { ok: false, error: error.message }
    }
    console.error('[transporte] ação falhou', (error as Error).name)
    return { ok: false, error: 'Não foi possível concluir. Tente novamente.' }
  }
}
