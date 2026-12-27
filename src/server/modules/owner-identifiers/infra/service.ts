/** Ligação ao Prisma real (abre conexão ao importar `@/server/db`). */
import { prisma } from '@/server/db'

import { getOwnerIdentifiers } from '../application/use-cases'
import { createPrismaOwnerIdentifiersRepository } from './prisma-repository'

export const getOwnerIdentifiersRepository = () => createPrismaOwnerIdentifiersRepository(prisma)

export const loadOwnerIdentifiers = (userId: string) =>
  getOwnerIdentifiers(getOwnerIdentifiersRepository(), userId)
