import { BudgetError } from '../domain/errors'
import type { BudgetBucket } from '../domain/types'
import {
  ensureCycle,
  inheritedSource,
  isInheritedLineId,
  materializeTwin,
} from './cycle-inheritance'
import { toLineView, type BudgetLineView } from './get-budget-cycle'
import type { BudgetDeps, BudgetLineData, BudgetLineRecord } from './ports'
import { resolveCurrentCycle } from './shared'
import { assertBudgetCents } from './upsert-budget-cycle'

export interface UpsertBudgetLineInput {
  today: string
  /** Presente = edita a linha; ausente = cria no ciclo corrente. */
  id?: string
  bucket?: BudgetBucket
  categoryId?: string | null
  label?: string
  /** NON_MONTHLY: valor ANUAL. */
  plannedCents?: number
}

function lineNotFound(): BudgetError {
  return new BudgetError('BUDGET_LINE_NOT_FOUND', 'Linha de orçamento não encontrada.')
}

function mergeLine(input: UpsertBudgetLineInput, current: BudgetLineRecord | null): BudgetLineData {
  const bucket = input.bucket ?? current?.bucket
  const label = (input.label ?? current?.label)?.trim()
  const plannedCents = input.plannedCents ?? current?.plannedCents
  if (!bucket || !label || plannedCents === undefined) {
    throw new BudgetError('BUDGET_INVALID_INPUT', 'Informe balde, nome e valor da linha.')
  }
  assertBudgetCents(plannedCents, 'plannedCents')
  const categoryId =
    input.categoryId === undefined ? (current?.categoryId ?? null) : input.categoryId
  return { bucket, label, plannedCents, categoryId }
}

/**
 * Categoria precisa ser de despesa do usuário e ter no máximo uma linha por ciclo (uma categoria
 * pertence a um único balde).
 */
async function assertCategory(
  deps: BudgetDeps,
  userId: string,
  categoryId: string,
  cycleId: string | null,
  lineId: string | undefined,
): Promise<void> {
  const categories = await deps.repo.listExpenseCategories(userId)
  if (!categories.some((category) => category.id === categoryId)) {
    throw new BudgetError('BUDGET_CATEGORY_NOT_FOUND', 'Categoria de despesa não encontrada.')
  }
  if (cycleId === null) return
  const lines = await deps.repo.listLines(userId, cycleId)
  if (lines.some((line) => line.categoryId === categoryId && line.id !== lineId)) {
    throw new BudgetError('BUDGET_DUPLICATE_LINE', 'Essa categoria já tem uma linha neste ciclo.', {
      categoryId,
    })
  }
}

export async function upsertBudgetLine(
  userId: string,
  input: UpsertBudgetLineInput,
  deps: BudgetDeps,
): Promise<BudgetLineView> {
  if (input.id !== undefined && isInheritedLineId(input.id)) {
    // Linha herdada: grava o ciclo corrente (cópia) e edita a cópia, nunca o histórico.
    const { cycle, settings } = await resolveCurrentCycle(userId, input.today, deps)
    const source = await inheritedSource(userId, cycle.start, input.id, deps)
    if (!source) throw lineNotFound()
    const data = mergeLine(input, source)
    if (data.categoryId !== null && data.categoryId !== source.categoryId) {
      await assertCategory(deps, userId, data.categoryId, source.cycleId, source.id)
    }
    const twin = await materializeTwin(userId, cycle, settings, source, deps)
    const updated = twin && (await deps.repo.updateLine(userId, twin.id, data))
    if (!updated) throw lineNotFound()
    return toLineView(updated)
  }

  if (input.id !== undefined) {
    const current = await deps.repo.findLine(userId, input.id)
    if (!current) throw lineNotFound()
    const data = mergeLine(input, current)
    if (data.categoryId !== null && data.categoryId !== current.categoryId) {
      await assertCategory(deps, userId, data.categoryId, current.cycleId, current.id)
    }
    const updated = await deps.repo.updateLine(userId, current.id, data)
    if (!updated) throw lineNotFound()
    return toLineView(updated)
  }

  // Valida antes de gravar qualquer coisa: entrada inválida não cria o ciclo.
  const data = mergeLine(input, null)
  const { cycle, settings } = await resolveCurrentCycle(userId, input.today, deps)
  const stored = await deps.repo.findCycle(userId, cycle.start)
  // Ciclo virtual: a unicidade de categoria vale contra as linhas que serão herdadas.
  const source = stored ?? (await deps.repo.findLatestCycleBefore(userId, cycle.start))
  if (data.categoryId !== null) {
    await assertCategory(deps, userId, data.categoryId, source?.cycle.id ?? null, undefined)
  }
  const cycleId = stored?.cycle.id ?? (await ensureCycle(userId, cycle, settings, deps)).cycle.id
  return toLineView(await deps.repo.insertLine(userId, cycleId, data))
}
