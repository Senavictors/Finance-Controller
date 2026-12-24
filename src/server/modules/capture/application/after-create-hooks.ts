/**
 * Ganchos que rodam depois do commit de uma captura (ex.: matching de recorrência na F3-01).
 * Falha num gancho é registrada e não desfaz o lançamento. Duplicata não roda ganchos.
 */
import type { MatchIncomingResult } from '@/server/modules/recurring'
import type { CaptureKind, CaptureResult } from './ports'
import { logFailure } from './shared'

export interface AfterCreateContext {
  userId: string
  kind: CaptureKind
  merchantId: string | null
  transactionIds: string[]
}

export type AfterCreateHook = (
  result: CaptureResult,
  ctx: AfterCreateContext,
) => void | Promise<void>

const hooks = new Set<AfterCreateHook>()

/** Registra um gancho global e devolve a função que o remove. */
export function registerAfterCreate(hook: AfterCreateHook): () => void {
  hooks.add(hook)
  return () => {
    hooks.delete(hook)
  }
}

/** `extra`: ganchos da própria chamada (ex.: atualizar o estabelecimento). */
export async function runAfterCreate(
  result: CaptureResult,
  ctx: AfterCreateContext,
  extra: AfterCreateHook[] = [],
): Promise<void> {
  for (const hook of [...extra, ...hooks]) {
    try {
      await hook(result, ctx)
    } catch (error) {
      logFailure('gancho afterCreate', error)
    }
  }
}

/**
 * Casa a captura com um previsto (FC2-F4-04). Ajusta o resultado: se o previsto absorveu o
 * lançamento, os ids passam a ser os dele. Compra no cartão: só a de uma parcela, via `adopt`
 * (a compra fica e assume a ocorrência); parcelada não casa.
 */
export function matchPlannedHook(
  match: (userId: string, transactionId: string) => Promise<MatchIncomingResult>,
  adopt?: (userId: string, transactionId: string) => Promise<MatchIncomingResult>,
): AfterCreateHook {
  return async (result, ctx) => {
    const first = ctx.transactionIds[0]
    if (!first || result.status === 'PLANNED') return
    const run =
      result.purchaseId === null ? match : ctx.transactionIds.length === 1 ? adopt : undefined
    if (!run) return
    const outcome = await run(ctx.userId, first)
    if (outcome.status === 'NO_MATCH') return
    if (outcome.applied) result.transactionIds = [outcome.transactionId]
    result.match = {
      confirmedPlanned: outcome.applied,
      candidates: outcome.applied
        ? []
        : outcome.candidates.map(({ id, name, date, amount }) => ({ id, name, date, amount })),
    }
  }
}
