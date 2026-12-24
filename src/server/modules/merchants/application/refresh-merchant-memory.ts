import { computeMemory } from '../domain/compute-memory'
import { preferredAccount } from '../domain/history'
import type { MerchantsDeps } from './ports'

export const REFRESH_HISTORY_LIMIT = 500

/**
 * Recalcula a memória a partir do ledger (cache): chamar de novo não muda nada, e chamar após
 * editar ou apagar um lançamento corrige o que foi aprendido. Merchant alheio: não faz nada.
 */
export async function refreshMerchantMemory(
  deps: MerchantsDeps,
  userId: string,
  merchantId: string,
): Promise<void> {
  if (!(await deps.merchants.findById(userId, merchantId))) return
  const today = deps.today()
  const history = await deps.merchants.listHistory(userId, {
    merchantIds: [merchantId],
    until: today,
    limit: REFRESH_HISTORY_LIMIT,
  })
  const memory = computeMemory(history, today)
  await deps.merchants.saveMemory(userId, merchantId, {
    recentCategoryIds: memory.recentCategoryIds,
    defaultCategoryId: memory.defaultCategoryId,
    defaultAccountId: preferredAccount(memory.accountUsage, today)?.accountId ?? null,
  })
}
