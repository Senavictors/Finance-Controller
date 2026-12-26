/**
 * Escopo de uma operação em relação à trava por período (FC2-EX-19). Quem chama (rota, tool,
 * rotina) envolve a chamada aqui para liberar a gravação e receber o que mudou em período
 * conferido; a regra em si é aplicada no ledger (`period-guard`). Sem escopo: recusa.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { PeriodImpact } from '../domain/period-lock'
import type { LedgerError } from '../domain/types'

interface Gate {
  allow: boolean
  impacts: PeriodImpact[]
  blocked: LedgerError | null
  parent: Gate | null
}

const gates = new AsyncLocalStorage<Gate>()
const modes = new AsyncLocalStorage<'routine' | 'silent'>()

export interface PeriodGateResult<T> {
  result: T
  /** Saldos conferidos que mudaram, somados por conta. */
  impacts: PeriodImpact[]
}

function summarize(impacts: readonly PeriodImpact[]): PeriodImpact[] {
  const byAccount = new Map<string, PeriodImpact>()
  for (const impact of impacts) {
    const seen = byAccount.get(impact.accountId)
    byAccount.set(impact.accountId, {
      ...impact,
      differenceCents: impact.differenceCents + (seen?.differenceCents ?? 0),
    })
  }
  return [...byAccount.values()].filter((impact) => impact.differenceCents !== 0)
}

/**
 * Executa `fn` num escopo da trava. `onError` recebe a recusa que aconteceu dentro dele, mesmo
 * que um módulo intermediário a tenha traduzido em outro erro.
 */
export async function runWithPeriodGate<T>(
  options: {
    allowReconciledPeriod?: boolean
    onError?: (error: unknown, blocked: LedgerError | null) => unknown
  },
  fn: () => Promise<T>,
): Promise<PeriodGateResult<T>> {
  const parent = gates.getStore() ?? null
  const gate: Gate = {
    allow: options.allowReconciledPeriod === true || parent?.allow === true,
    impacts: [],
    blocked: null,
    parent,
  }
  try {
    const result = await gates.run(gate, fn)
    return { result, impacts: summarize(gate.impacts) }
  } catch (error) {
    throw options.onError ? options.onError(error, gate.blocked) : error
  }
}

/**
 * Rotina automática (recorrências, matching) ou desfazer: não é recusada; o que mudar em
 * período conferido é informado ao escopo de quem chamou.
 */
export function asPeriodRoutine<T>(fn: () => Promise<T>): Promise<T> {
  return modes.run('routine', fn)
}

/**
 * Promoção de situação por data na fatura: a conferência do cartão já soma todas as situações
 * até a data, então não há saldo conferido a proteger nem a avisar.
 */
export function outsidePeriodLock<T>(fn: () => Promise<T>): Promise<T> {
  return modes.run('silent', fn)
}

export const periodMode = () => modes.getStore()
export const periodAllowed = () => gates.getStore()?.allow === true

export function reportPeriodImpacts(impacts: readonly PeriodImpact[]): void {
  for (let gate = gates.getStore() ?? null; gate; gate = gate.parent) gate.impacts.push(...impacts)
}

export function reportPeriodBlock(error: LedgerError): void {
  for (let gate = gates.getStore() ?? null; gate; gate = gate.parent) gate.blocked = error
}
