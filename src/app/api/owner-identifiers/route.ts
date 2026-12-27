import { ownerIdentifiersRoutes } from '@/server/modules/owner-identifiers/http/route'
import { getOwnerIdentifiersRepository } from '@/server/modules/owner-identifiers/infra/service'

export const { GET, PUT, DELETE } = ownerIdentifiersRoutes(getOwnerIdentifiersRepository)
