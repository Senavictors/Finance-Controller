import { merchantDisplayName, normalizeMerchantKey } from '../domain/normalize-merchant'
import type { MerchantsDeps } from './ports'

/** Acha ou cria o merchant da descrição. `null` se a descrição não identifica um. */
export async function resolveMerchant(
  deps: Pick<MerchantsDeps, 'merchants'>,
  userId: string,
  description: string,
): Promise<{ id: string; key: string } | null> {
  const key = normalizeMerchantKey(description)
  if (!key) return null
  const merchant = await deps.merchants.ensureByKey(userId, {
    key,
    name: merchantDisplayName(description),
  })
  return { id: merchant.id, key: merchant.normalizedKey }
}
