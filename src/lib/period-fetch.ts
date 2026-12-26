/**
 * `fetch` das escritas da tela com a trava por período conferido (FC2-EX-19): na recusa, pede a
 * confirmação "Gravar mesmo assim" e reenvia com a liberação; depois avisa para reconferir.
 */
import { formatCurrency } from '@/lib/format'

export const PERIOD_HEADER = 'x-permitir-periodo-conferido'
export const PERIOD_ERROR_CODE = 'LEDGER_RECONCILED_PERIOD'

export interface PeriodHandlers {
  /** Mostra a recusa; `true` quando o dono manda gravar mesmo assim. */
  confirm(message: string, confirmLabel?: string): Promise<boolean>
  notify(message: string): void
}

let handlers: PeriodHandlers | null = null

/** A moldura do app registra o diálogo; devolve como desfazer o registro. */
export function registerPeriodHandlers(next: PeriodHandlers): () => void {
  handlers = next
  return () => {
    if (handlers === next) handlers = null
  }
}

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  if (typeof response.clone !== 'function') return {}
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null)
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
}

const day = (iso: string) => iso.split('-').reverse().join('/')

interface Impact {
  accountName: string | null
  reconciledUntil: string
  differenceCents: number
}

async function announce(response: Response): Promise<void> {
  if (!response.ok || !handlers) return
  const impacts = (await bodyOf(response)).periodoConferido
  if (!Array.isArray(impacts) || impacts.length === 0) return
  const accounts = (impacts as Impact[])
    .map(
      (item) =>
        `${item.accountName ?? 'conta'} (até ${day(item.reconciledUntil)}, ` +
        `diferença de ${formatCurrency(item.differenceCents)})`,
    )
    .join('; ')
  handlers.notify(`O saldo já conferido mudou: ${accounts}. Refaça a conferência da conta.`)
}

export interface PeriodContext {
  /** O que está sendo feito, quando o diálogo pode abrir longe de onde a ação começou. */
  subject: string
  confirmLabel: string
}

export async function periodFetch(
  url: string,
  init?: RequestInit,
  context?: PeriodContext,
): Promise<Response> {
  let response = await fetch(url, init)
  if (response.status === 409 && handlers) {
    const body = await bodyOf(response)
    if (body.code === PERIOD_ERROR_CODE) {
      const refusal = String(body.error ?? '')
      const message = context ? `${context.subject}. ${refusal}` : refusal
      if (!(await handlers.confirm(message, context?.confirmLabel))) return response
      const headers = new Headers(init?.headers)
      headers.set(PERIOD_HEADER, 'true')
      response = await fetch(url, { ...init, headers })
    }
  }
  await announce(response)
  return response
}
