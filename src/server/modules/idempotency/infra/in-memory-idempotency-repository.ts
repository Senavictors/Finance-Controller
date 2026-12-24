import type { IdempotencyId, IdempotencyRepository } from '../application/run-once'

export function createInMemoryIdempotencyRepository(): IdempotencyRepository {
  const rows = new Map<string, string | null>()
  const keyOf = ({ userId, scope, key }: IdempotencyId) => JSON.stringify([userId, scope, key])
  return {
    async find(id) {
      const resultId = rows.get(keyOf(id))
      return resultId === undefined ? null : { resultId }
    },
    async reserve(id) {
      if (rows.has(keyOf(id))) return false
      rows.set(keyOf(id), null)
      return true
    },
    async complete(id, resultId) {
      rows.set(keyOf(id), resultId)
    },
    async release(id) {
      if (rows.get(keyOf(id)) === null) rows.delete(keyOf(id))
    },
  }
}
