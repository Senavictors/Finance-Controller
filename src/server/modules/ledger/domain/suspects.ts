/**
 * Candidatos a explicar a diferença de uma conferência (FC2-F1-12). Puro e determinístico: só
 * sugere, nunca altera dados. `difference = banco - app`, em centavos.
 */
import { countsInComparison, dateKey } from './reconciliation'
import type { AccountKind, TxnStatus } from './types'

export const MAX_PENDING_CANDIDATES = 40
export const MAX_SUSPECTS_PER_KIND = 10
/** Quantos dias depois da data ainda podem pertencer ao período. */
export const FUTURE_WINDOW_DAYS = 5
const DAY_MS = 86_400_000

const formatBRL = (cents: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100)

export type SuspectKind =
  | 'EXACT_MATCH_PENDING'
  | 'SAME_SIGN_PENDING_SUM'
  | 'POSSIBLE_DUPLICATE'
  | 'EXACT_AMOUNT'
  | 'FUTURE_DATED'
  | 'OVERDUE_PENDING'
  | 'MISSING_ENTRY_HINT'

export interface SuspectTxn {
  id: string
  date: Date
  amount: number
  description: string
  status: TxnStatus
}

export interface ReconciliationSuspect {
  kind: SuspectKind
  transactionIds: string[]
  amountSum: number
  reason: string
  items: SuspectTxn[]
}

export interface FindSuspectsArgs {
  accountType: AccountKind
  asOfDate: Date
  difference: number
  /** Lançamentos da conta ainda não cobertos por conferência anterior. */
  txns: readonly SuspectTxn[]
}

const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const suspect = (
  kind: SuspectKind,
  items: SuspectTxn[],
  reason: string,
): ReconciliationSuspect => ({
  kind,
  items,
  transactionIds: items.map((t) => t.id),
  amountSum: items.reduce((sum, t) => sum + t.amount, 0),
  reason,
})

/** Primeiros subconjuntos de 2 ou 3 itens (mesmo sinal da diferença) que somam a diferença. */
function subsets(items: SuspectTxn[], difference: number): SuspectTxn[][] {
  const found: SuspectTxn[][] = []
  const full = () => found.length >= MAX_SUSPECTS_PER_KIND
  for (let i = 0; i < items.length && !full(); i += 1) {
    for (let j = i + 1; j < items.length && !full(); j += 1) {
      const pair = items[i]!.amount + items[j]!.amount
      if (pair === difference) found.push([items[i]!, items[j]!])
      for (let k = j + 1; k < items.length && !full(); k += 1) {
        if (pair + items[k]!.amount === difference) found.push([items[i]!, items[j]!, items[k]!])
      }
    }
  }
  return found
}

function duplicates(items: SuspectTxn[]): SuspectTxn[][] {
  const groups = new Map<string, SuspectTxn[]>()
  for (const txn of items) {
    const key = `${txn.amount}|${normalize(txn.description)}`
    groups.set(key, [...(groups.get(key) ?? []), txn])
  }
  const pairs: SuspectTxn[][] = []
  for (const group of groups.values()) {
    for (let i = 1; i < group.length; i += 1) {
      const [a, b] = [group[i - 1]!, group[i]!]
      if (Math.abs(a.date.getTime() - b.date.getTime()) <= DAY_MS) pairs.push([a, b])
    }
  }
  return pairs
}

export function findSuspects(args: FindSuspectsArgs): ReconciliationSuspect[] {
  const { accountType, asOfDate, difference } = args
  if (difference === 0) return []
  const limit = dateKey(asOfDate)
  // Ordem estável: mais recentes primeiro.
  const txns = [...args.txns].sort(
    (a, b) => b.date.getTime() - a.date.getTime() || a.id.localeCompare(b.id),
  )
  const until = txns.filter((t) => dateKey(t.date) <= limit)
  const open = until.filter((t) => t.status === 'PENDING' || t.status === 'PLANNED')
  const comparable = until.filter((t) => countsInComparison(accountType, t.status))
  const out: ReconciliationSuspect[] = []
  const used = new Set<string>()
  const push = (items: ReconciliationSuspect[]) => {
    for (const item of items.slice(0, MAX_SUSPECTS_PER_KIND)) {
      out.push(item)
      item.transactionIds.forEach((id) => used.add(id))
    }
  }

  push(
    open
      .filter((t) => Math.abs(t.amount) === Math.abs(difference))
      .map((t) =>
        suspect(
          'EXACT_MATCH_PENDING',
          [t],
          countsInComparison(accountType, t.status)
            ? 'Pendente ou previsto de valor igual à diferença. No cartão ele já entra na conta: confira se o banco realmente o cobrou.'
            : 'Pendente ou previsto de valor igual à diferença: o banco pode já ter lançado.',
        ),
      ),
  )

  const sameSign = open
    .filter((t) => !countsInComparison(accountType, t.status))
    .filter((t) => Math.sign(t.amount) === Math.sign(difference))
    .filter((t) => Math.abs(t.amount) < Math.abs(difference))
    .slice(0, MAX_PENDING_CANDIDATES)
  push(
    subsets(sameSign, difference).map((items) =>
      suspect(
        'SAME_SIGN_PENDING_SUM',
        items,
        `A soma destes ${items.length} pendentes é igual à diferença.`,
      ),
    ),
  )

  const explains = (pair: SuspectTxn[]) => Math.abs(pair[0]!.amount) === Math.abs(difference)
  push(
    duplicates(comparable)
      .sort((a, b) => Number(explains(b)) - Number(explains(a)))
      .map((pair) =>
        suspect(
          'POSSIBLE_DUPLICATE',
          pair,
          explains(pair)
            ? 'Mesmo valor e descrição em datas próximas, e o valor é igual à diferença: provável duplicata.'
            : 'Mesmo valor e descrição em datas próximas: pode ser duplicata.',
        ),
      ),
  )

  push(
    comparable
      .filter((t) => Math.abs(t.amount) === Math.abs(difference) && !used.has(t.id))
      .map((t) =>
        suspect(
          'EXACT_AMOUNT',
          [t],
          'Valor igual à diferença: confira se existe no banco, se o sinal e a conta estão certos.',
        ),
      ),
  )

  const after = txns.filter((t) => {
    const gap = t.date.getTime() - asOfDate.getTime()
    return (
      dateKey(t.date) > limit &&
      gap <= FUTURE_WINDOW_DAYS * DAY_MS &&
      (t.status === 'CLEARED' || t.status === 'RECONCILED')
    )
  })
  const single = after.filter((t) => t.amount === difference)
  const whole = after.reduce((sum, t) => sum + t.amount, 0) === difference && after.length > 1
  push(
    (single.length > 0 ? single.map((t) => [t]) : whole ? [after] : []).map((items) =>
      suspect(
        'FUTURE_DATED',
        items,
        'Lançado depois da data conferida, mas o banco pode já ter considerado.',
      ),
    ),
  )

  const explained = out.length > 0
  push(
    open
      .filter((t) => dateKey(t.date) < limit && !used.has(t.id))
      .map((t) =>
        suspect(
          'OVERDUE_PENDING',
          [t],
          'Pendente ou previsto vencido: confirme se aconteceu ou apague.',
        ),
      ),
  )
  if (!explained) {
    out.push(
      suspect(
        'MISSING_ENTRY_HINT',
        [],
        `Nada explica sozinho: pode faltar um lançamento de ${formatBRL(difference)}.`,
      ),
    )
  }
  return out
}
