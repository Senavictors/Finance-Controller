/**
 * Herança do orçamento entre ciclos (FC2-F3-05): o ciclo novo nasce com flex, colchão e linhas do
 * ciclo anterior mais recente. A renda prevista não é copiada: é de cada ciclo.
 */
import type { CycleWindow } from '../domain/cycle'
import type { BudgetDeps, BudgetLineData, BudgetLineRecord, BudgetSettings } from './ports'

/** Prefixo do id de uma linha mostrada em ciclo virtual (ainda pertence ao ciclo anterior). */
export const INHERITED_LINE_PREFIX = 'inherited:'

export const isInheritedLineId = (id: string) => id.startsWith(INHERITED_LINE_PREFIX)

const dataOf = ({ bucket, categoryId, label, plannedCents }: BudgetLineRecord): BudgetLineData => ({
  bucket,
  categoryId,
  label,
  plannedCents,
})

/** Ciclo gravado da janela; se não existe, cria copiando o anterior. */
export async function ensureCycle(
  userId: string,
  window: CycleWindow,
  settings: BudgetSettings,
  deps: BudgetDeps,
) {
  const stored = await deps.repo.findCycle(userId, window.start)
  if (stored) return stored
  const previous = await deps.repo.findLatestCycleBefore(userId, window.start)
  return deps.repo.createCycleWithLines(
    userId,
    {
      startDate: window.start,
      endDate: window.end,
      flexCents: previous?.cycle.flexCents ?? 0,
      cushionCents: previous?.cycle.cushionCents ?? settings.cushionCents,
      expectedIncomeCents: null,
    },
    (previous?.lines ?? []).map(dataOf),
  )
}

/** Linha do ciclo anterior apontada por um id herdado. */
export async function inheritedSource(
  userId: string,
  startDate: string,
  lineId: string,
  deps: BudgetDeps,
): Promise<BudgetLineRecord | undefined> {
  const previous = await deps.repo.findLatestCycleBefore(userId, startDate)
  const sourceId = lineId.slice(INHERITED_LINE_PREFIX.length)
  return previous?.lines.find((line) => line.id === sourceId)
}

/** Grava o ciclo corrente e devolve a cópia da linha herdada. */
export async function materializeTwin(
  userId: string,
  window: CycleWindow,
  settings: BudgetSettings,
  source: BudgetLineRecord,
  deps: BudgetDeps,
): Promise<BudgetLineRecord | undefined> {
  const { lines } = await ensureCycle(userId, window, settings, deps)
  const wanted = JSON.stringify(dataOf(source))
  return lines.find((line) => JSON.stringify(dataOf(line)) === wanted)
}
