/**
 * Sugestões dispensadas (FC2-EX-24) na tabela `Memory`, em chave reservada. Só este arquivo lê ou
 * escreve essa chave. Guarda apenas as chaves estáveis (hash) e a data: nada de descrição ou valor.
 */
import type { PrismaClient } from '@/generated/prisma/client'

import type { Dismissal, DismissalRepository } from '../application/insight-ports'

export const DISMISSED_SUGGESTIONS_KEY = 'recurrence-dismissed'
const SCOPE = 'system'

function parse(value: unknown): Dismissal[] {
  const items = (value as { items?: unknown } | null)?.items
  if (!Array.isArray(items)) return []
  return items.flatMap((item: Partial<Dismissal> | null) =>
    typeof item?.chave === 'string' && typeof item.dismissedAt === 'string'
      ? [
          {
            chave: item.chave,
            chaves: Array.isArray(item.chaves)
              ? item.chaves.filter((k): k is string => typeof k === 'string')
              : [item.chave],
            dismissedAt: item.dismissedAt,
          },
        ]
      : [],
  )
}

export function createPrismaDismissalRepository(db: PrismaClient): DismissalRepository {
  return {
    async list(userId) {
      const row = await db.memory.findUnique({
        where: { userId_key: { userId, key: DISMISSED_SUGGESTIONS_KEY } },
      })
      return row ? parse(row.value) : []
    },

    async save(userId, items) {
      const value = {
        items: items.map(({ chave, chaves, dismissedAt }) => ({ chave, chaves, dismissedAt })),
      }
      await db.memory.upsert({
        where: { userId_key: { userId, key: DISMISSED_SUGGESTIONS_KEY } },
        create: { userId, key: DISMISSED_SUGGESTIONS_KEY, scope: SCOPE, value },
        update: { scope: SCOPE, value },
      })
    },
  }
}
