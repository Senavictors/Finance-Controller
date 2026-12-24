import { onRollback } from '@/server/modules/ledger'
import type { GoalRepository } from '../application/ports'
import type { GoalRecord } from '../domain/types'

/** Repositório em memória (testes): participa do rollback da unit of work do ledger. */
export class InMemoryGoalRepository implements GoalRepository {
  readonly goals = new Map<string, GoalRecord>()
  private clock = Date.UTC(2026, 9, 5, 12, 0, 0)

  private tick(): Date {
    this.clock += 1000
    return new Date(this.clock)
  }

  insert: GoalRepository['insert'] = async (goal, tx) => {
    const at = this.tick()
    const record = { ...goal, createdAt: at, updatedAt: at }
    this.goals.set(goal.id, record)
    onRollback(tx, () => this.goals.delete(goal.id))
    return { ...record }
  }

  find: GoalRepository['find'] = async (userId, id) => {
    const goal = this.goals.get(id)
    return goal && goal.userId === userId ? { ...goal } : null
  }

  list: GoalRepository['list'] = async (userId) =>
    [...this.goals.values()].filter((g) => g.userId === userId).map((g) => ({ ...g }))

  update: GoalRepository['update'] = async (userId, id, patch, tx) => {
    const before = this.goals.get(id)
    if (!before || before.userId !== userId) return null
    const next = { ...before, ...patch, updatedAt: this.tick() }
    this.goals.set(id, next)
    onRollback(tx, () => this.goals.set(id, before))
    return { ...next }
  }

  // Sem concorrência real em memória: os locks só existem no Postgres.
  lock: GoalRepository['lock'] = async () => {}
  lockPriorities: GoalRepository['lockPriorities'] = async () => {}
}
