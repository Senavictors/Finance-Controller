/**
 * Sugestões dispensadas (FC2-EX-24) na tabela `Memory`, uma linha por dispensa, em chaves de prefixo
 * reservado: a unicidade `(userId, key)` torna cada gravação atômica. Só este arquivo lê ou escreve
 * essas chaves. Guarda apenas hashes e a data: nada de descrição ou valor.
 */
import type { PrismaClient } from '@/generated/prisma/client'

import type { Dismissal, DismissalRepository } from '../application/insight-ports'

export const DISMISSED_SUGGESTIONS_KEY = 'recurrence-dismissed'
const PREFIX = `${DISMISSED_SUGGESTIONS_KEY}:`
const SCOPE = 'system'

function parse(value: unknown): Dismissal[] {
  const item = value as Partial<Dismissal> | null
  if (typeof item?.chave !== 'string' || typeof item.dismissedAt !== 'string') return []
  const chaves = Array.isArray(item.chaves)
    ? item.chaves.filter((k): k is string => typeof k === 'string')
    : [item.chave]
  return [{ chave: item.chave, chaves, dismissedAt: item.dismissedAt }]
}

const isUniqueViolation = (error: unknown) => (error as { code?: unknown } | null)?.code === 'P2002'

export function createPrismaDismissalRepository(db: PrismaClient): DismissalRepository {
  return {
    async list(userId) {
      const rows = await db.memory.findMany({
        where: { userId, key: { startsWith: PREFIX } },
        select: { value: true },
      })
      return rows.flatMap((row) => parse(row.value))
    },

    async add(userId, { chave, chaves, dismissedAt }) {
      const key = `${PREFIX}${chave}`
      const item = { chave, chaves, dismissedAt }
      try {
        await db.memory.create({ data: { userId, key, scope: SCOPE, value: item } })
        return item
      } catch (error) {
        if (!isUniqueViolation(error)) throw error
        const row = await db.memory.findUnique({ where: { userId_key: { userId, key } } })
        return parse(row?.value)[0] ?? item
      }
    },

    async remove(userId, chave) {
      const { count } = await db.memory.deleteMany({
        where: { userId, key: `${PREFIX}${chave}` },
      })
      return count > 0
    },
  }
}
