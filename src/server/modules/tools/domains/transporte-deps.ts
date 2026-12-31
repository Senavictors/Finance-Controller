/** Transporte ligado aos serviços reais (abre conexão ao importar). */
import { calendarDayInZone } from '@/server/modules/budget'
import { getTransportDeps } from '@/server/modules/transport/infra/default-deps'

import type { TransporteDeps } from './transporte'

export function getTransporteDeps(): TransporteDeps {
  return { ...getTransportDeps(), today: () => calendarDayInZone(new Date()) }
}
