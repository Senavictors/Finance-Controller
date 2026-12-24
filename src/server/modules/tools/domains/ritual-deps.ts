/** Dependências reais da tool de ritual (abre conexão ao importar). */
import { todayInBusinessZone } from '@/lib/period'
import { getRitual } from '@/server/modules/ritual/application/get-ritual'
import { getRitualRepository } from '@/server/modules/ritual/infra/default-deps'

import type { RitualDeps } from './ritual'

export function getRitualDeps(): RitualDeps {
  const repository = getRitualRepository()
  return {
    getRitual: (userId) =>
      getRitual(userId, { now: new Date(), dayOf: todayInBusinessZone }, repository),
  }
}
