/**
 * Limites separados do ciclo (FC2-EX-38, RN-01 a RN-12; ADR-035). Puro: `today` é parâmetro e os
 * valores são centavos inteiros. O gasto de cada limite é o de `computeFlex().watch`, sem
 * recalcular; o parentesco usa a mesma linhagem de `watchlistsFromLines`.
 */
import { lineage, parentMap, type BucketLine, type CategoryNode } from './buckets'
import { cyclePosition, type CycleWindow } from './cycle'
import { limitStatus } from './flex'
import type { FlexResult, FlexStatus } from './types'

export const REST_LIMIT_KEY = 'rest'
export const REST_LIMIT_LABEL = 'Lazer e outros'
/** RN-05: nome de `rest` quando já existe um limite na categoria de lazer. */
export const REST_LIMIT_LABEL_WITH_LEISURE = 'Outros gastos'
export const LEISURE_CATEGORY_KEY = 'lazer'

export interface SpendingLimit {
  /** `line:<id da linha>` ou `rest`. */
  key: string
  kind: 'CATEGORY' | 'REST'
  lineId: string | null
  categoryId: string | null
  /** Nome da linha, ou o da RN-05. */
  label: string
  parentKey: string | null
  limitCents: number
  spentCents: number
  /** `limite - gasto`; pode ser negativo. */
  remainingCents: number
  /** O que cabe: o restante, limitado pelo `availableCents` do pai (RN-07). */
  availableCents: number
  /** Percentual do limite (80 = 80%), sem arredondamento; 0 com limite zero. */
  pct: number
  /** `gasto * dias / (limite * dia)`; `null` com limite zero. */
  pace: number | null
  idealSpentTodayCents: number
  status: FlexStatus
}

export interface LimitsResult {
  /** Principais na ordem das linhas, cada um seguido dos sublimites; `rest` por último. */
  items: SpendingLimit[]
  /** Soma só dos limites principais. */
  allocatedCents: number
  overAllocatedCents: number
  /** Categorias que formaram o gasto de `rest`, do maior para o menor. */
  restCategories: Array<{ categoryId: string | null; spentCents: number }>
}

export interface LimitsInput {
  today: string
  cycle: CycleWindow
  categories: ReadonlyArray<CategoryNode & { key?: string }>
  lines: ReadonlyArray<BucketLine & { id: string; label: string }>
  /** Resultado de `computeFlex` para as mesmas linhas e categorias. */
  flex: Pick<FlexResult, 'flexCents' | 'spentCents' | 'byCategory' | 'watch'>
}

export function computeLimits(input: LimitsInput): LimitsResult {
  const { flex, categories } = input
  const { dayIndex, daysInCycle } = cyclePosition(input.today, input.cycle)
  const parents = parentMap(categories)

  // RN-11: o mesmo filtro das watchlists.
  const limitLines = input.lines.filter(
    (line) => line.bucket === 'FLEX' && line.categoryId !== null && line.plannedCents > 0,
  )
  const byCategory = new Map(limitLines.map((line) => [line.categoryId!, line]))
  const spentByCategory = new Map(flex.watch.map((item) => [item.categoryId, item.spentCents]))
  /** RN-02: o ancestral mais próximo que também tem limite. */
  const parentLine = (categoryId: string) => {
    const owner = lineage(categoryId, parents)
      .slice(1)
      .find((id) => byCategory.has(id))
    return owner === undefined ? undefined : byCategory.get(owner)
  }

  const measure = (spentCents: number, limitCents: number) => ({
    limitCents,
    spentCents,
    remainingCents: limitCents - spentCents,
    pct: limitCents > 0 ? (spentCents * 100) / limitCents : 0,
    pace: limitCents > 0 ? (spentCents * daysInCycle) / (limitCents * dayIndex) : null,
    idealSpentTodayCents: Math.floor((limitCents * dayIndex) / daysInCycle),
    status: limitStatus(spentCents, limitCents),
  })

  const items: SpendingLimit[] = []
  const append = (line: (typeof limitLines)[number], parent: SpendingLimit | null) => {
    const values = measure(spentByCategory.get(line.categoryId!) ?? 0, line.plannedCents)
    const item: SpendingLimit = {
      key: `line:${line.id}`,
      kind: 'CATEGORY',
      lineId: line.id,
      categoryId: line.categoryId,
      label: line.label,
      parentKey: parent?.key ?? null,
      ...values,
      availableCents: parent
        ? Math.min(values.remainingCents, parent.availableCents)
        : values.remainingCents,
    }
    items.push(item)
    for (const child of limitLines) {
      if (parentLine(child.categoryId!) === line) append(child, item)
    }
  }
  for (const line of limitLines) {
    if (!parentLine(line.categoryId!)) append(line, null)
  }

  const principals = items.filter((item) => item.parentKey === null)
  const allocatedCents = principals.reduce((sum, item) => sum + item.limitCents, 0)
  const overAllocatedCents = flex.flexCents > 0 ? Math.max(0, allocatedCents - flex.flexCents) : 0

  // RN-04: com Flex zero, `rest` não existe.
  if (flex.flexCents <= 0) {
    return { items, allocatedCents, overAllocatedCents, restCategories: [] }
  }

  const spentCents = flex.spentCents - principals.reduce((sum, item) => sum + item.spentCents, 0)
  const values = measure(spentCents, Math.max(0, flex.flexCents - allocatedCents))
  const hasLeisureLine = categories.some(
    (category) => category.key === LEISURE_CATEGORY_KEY && byCategory.has(category.id),
  )
  items.push({
    key: REST_LIMIT_KEY,
    kind: 'REST',
    lineId: null,
    categoryId: null,
    label: hasLeisureLine ? REST_LIMIT_LABEL_WITH_LEISURE : REST_LIMIT_LABEL,
    parentKey: null,
    ...values,
    availableCents: values.remainingCents,
  })

  const covered = new Set(principals.map((item) => item.categoryId))
  const restCategories = flex.byCategory
    .filter(
      (item) =>
        item.spentCents !== 0 &&
        (item.categoryId === null ||
          !lineage(item.categoryId, parents).some((id) => covered.has(id))),
    )
    .map(({ categoryId, spentCents }) => ({ categoryId, spentCents }))

  return { items, allocatedCents, overAllocatedCents, restCategories }
}

/**
 * RN-09: quanto os restantes positivos (principais e `rest`) passam do livre do Disponível.
 * Sublimite não entra: já está dentro do limite da mãe.
 */
export function uncoveredLimitsCents(limits: LimitsResult, freeCents: number): number {
  const remaining = limits.items
    .filter((item) => item.parentKey === null)
    .reduce((sum, item) => sum + Math.max(0, item.remainingCents), 0)
  return Math.max(0, remaining - Math.max(0, freeCents))
}
