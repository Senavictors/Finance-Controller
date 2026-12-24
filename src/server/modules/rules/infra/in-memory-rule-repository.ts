import type { RuleRecord, RuleRepository } from '../application/ports'

export function createInMemoryRuleRepository(): RuleRepository {
  const rows: Array<RuleRecord & { userId: string }> = []
  let seq = 0
  const find = (userId: string, id: string) =>
    rows.find((row) => row.userId === userId && row.id === id)

  return {
    async list(userId) {
      return rows.filter((row) => row.userId === userId).map((row) => ({ ...row }))
    },
    async create(userId, data) {
      seq += 1
      const row = {
        ...data,
        userId,
        id: `sintetico-regra-${seq}`,
        hits: 0,
        lastHitAt: null,
        createdAt: new Date(Date.UTC(2030, 0, 1, 12, 0, seq)),
      }
      rows.push(row)
      return { ...row }
    },
    async update(userId, id, patch) {
      const row = find(userId, id)
      if (!row) return null
      return { ...Object.assign(row, patch) }
    },
    async delete(userId, id) {
      const row = find(userId, id)
      if (row) rows.splice(rows.indexOf(row), 1)
      return Boolean(row)
    },
    async recordHits(userId, hits, at) {
      for (const [id, count] of hits) {
        const row = find(userId, id)
        if (row) Object.assign(row, { hits: row.hits + count, lastHitAt: at })
      }
    },
  }
}
