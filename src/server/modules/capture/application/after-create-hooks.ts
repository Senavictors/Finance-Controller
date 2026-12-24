/**
 * Ganchos que rodam depois do commit de uma captura (ex.: matching de recorrência na F3-01).
 * Falha num gancho é registrada e não desfaz o lançamento. Duplicata não roda ganchos.
 */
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
