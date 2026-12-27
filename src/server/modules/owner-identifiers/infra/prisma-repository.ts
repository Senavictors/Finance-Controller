/**
 * O cadastro mora na tabela `memories`, numa chave reservada. Este é o único arquivo que lê ou
 * escreve essa tabela (há teste que garante): nenhuma tool, rota de memória ou prompt a alcança.
 */
import type { PrismaClient } from '@/generated/prisma/client'

import type { OwnerIdentifiersRepository } from '../application/ports'

export const OWNER_IDENTIFIERS_KEY = 'owner-identifiers'
const SCOPE = 'system'

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

export function createPrismaOwnerIdentifiersRepository(
  db: PrismaClient,
): OwnerIdentifiersRepository {
  return {
    async find(userId) {
      const row = await db.memory.findUnique({
        where: { userId_key: { userId, key: OWNER_IDENTIFIERS_KEY } },
      })
      if (!row) return null
      const value = (row.value ?? {}) as { names?: unknown; cnpjs?: unknown }
      return { names: strings(value.names), cnpjs: strings(value.cnpjs) }
    },

    async save(userId, value) {
      const data = { names: value.names, cnpjs: value.cnpjs }
      await db.memory.upsert({
        where: { userId_key: { userId, key: OWNER_IDENTIFIERS_KEY } },
        create: { userId, key: OWNER_IDENTIFIERS_KEY, scope: SCOPE, value: data },
        update: { scope: SCOPE, value: data },
      })
    },

    async remove(userId) {
      await db.memory.deleteMany({ where: { userId, key: OWNER_IDENTIFIERS_KEY } })
    },
  }
}
