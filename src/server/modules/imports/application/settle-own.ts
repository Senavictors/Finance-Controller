/**
 * Linhas cuja contraparte é o próprio dono, ou cuja conta ele escolheu (FC2-EX-21): nunca viram
 * gasto nem renda. Viram transferência quando a outra conta é certa; senão ficam de fora.
 */
import { countsInPeriodLock, periodAllowed } from '@/server/modules/ledger'
import {
  TRANSFER_DAY_WINDOW,
  indicatesTransfer,
  type MatchingDeps,
} from '@/server/modules/matching'

import { cardBrandOf } from '../domain/card-payment'
import type { OwnerMatch } from '../domain/owner-match'
import type { ImportAccountRef } from './ports'
import {
  changesConferred,
  existingMovements,
  hasLinks,
  sideOf,
  type PossibleTransferReason,
  type SettleItem,
  type TransferPair,
} from './settle'

const DAY_MS = 86_400_000
const isoDay = (date: Date) => date.toISOString().slice(0, 10)
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS
const signed = ({ entry }: SettleItem) =>
  entry.ledgerKind === 'EXPENSE' ? -entry.ledgerAmount : entry.ledgerAmount

export interface OwnItem extends SettleItem {
  /** `null`: não casou com o cadastro; entrou aqui porque o dono escolheu a conta. */
  match: OwnerMatch | null
  /** Conta escolhida pelo dono. */
  chosen: ImportAccountRef | null
}

export type UnpairedReason =
  /** Nenhuma conta do dono serve. */
  | 'NO_CANDIDATE'
  /** Mais de uma serve. */
  | 'MANY_CANDIDATES'
  /** A outra conta já tem lançamento de mesmo valor que não dá para juntar sozinho. */
  | 'OTHER_SIDE_EXISTS'
  /** Previsto, ou conta ainda não criada: não vira transferência pela importação. */
  | 'NOT_ELIGIBLE'

export type OwnPlan =
  | {
      type: 'CREATE'
      other: ImportAccountRef
      /** Linha do próprio lote que é a outra perna. */
      partner: SettleItem | null
      origin: 'identificador' | 'escolha'
      pair: TransferPair
    }
  | { type: 'CONVERT'; pair: TransferPair; origin: 'identificador' | 'escolha' }
  /** `pair`: o segundo item do lote, gravado junto com o primeiro. */
  | { type: 'PARTNER' }
  | { type: 'UNPAIRED'; reason: UnpairedReason }
  | { type: 'POSSIBLE'; pairs: Array<TransferPair & { reason: PossibleTransferReason }> }
  | { type: 'PERIOD'; account: ImportAccountRef; until: string }

export const eligibleAccounts = (accounts: Iterable<ImportAccountRef>, ownId: string) =>
  [...accounts].filter(
    (account) => account.type !== 'CREDIT_CARD' && !account.isArchived && account.id !== ownId,
  )

/** As contas que podem ser a outra ponta: CNPJ pede PJ; a instituição citada tem de bater. */
export function candidateAccounts(
  match: OwnerMatch,
  own: ImportAccountRef,
  accounts: Iterable<ImportAccountRef>,
  business: ReadonlySet<string>,
): ImportAccountRef[] {
  return eligibleAccounts(accounts, own.id)
    .filter((account) => {
      if (match.by === 'CNPJ') return business.has(account.id)
      return !business.has(own.id) || !business.has(account.id)
    })
    .filter((account) => !match.institution || cardBrandOf(account) === match.institution)
}

export async function planOwnTransfers(
  conc: MatchingDeps,
  userId: string,
  input: {
    items: readonly OwnItem[]
    /** Outros itens novos do lote: podem ser a outra perna. */
    others: readonly SettleItem[]
    accounts: readonly ImportAccountRef[]
    business: ReadonlySet<string>
    reconciledUntil: (accountIds: string[]) => Promise<ReadonlyMap<string, Date>>
    isOwnerText: (description: string) => boolean
  },
): Promise<{ plans: Map<string, OwnPlan>; taken: Set<string> }> {
  const plans = new Map<string, OwnPlan>()
  const taken = new Set<string>()
  const { items } = input
  if (items.length === 0) return { plans, taken }
  const cash = new Map(
    input.accounts.filter((a) => a.type !== 'CREDIT_CARD').map((a) => [a.id, a] as const),
  )
  const times = items.map((item) => item.entry.date.getTime())
  const window = TRANSFER_DAY_WINDOW * DAY_MS
  const existing = await existingMovements(
    conc,
    userId,
    new Map([...cash.values()].map((a) => [a.id, a.name])),
    { from: new Date(Math.min(...times) - window), to: new Date(Math.max(...times) + window) },
  )
  const limits = await input.reconciledUntil([...cash.keys()])
  const fresh: SettleItem[] = [...items, ...input.others]

  for (const item of items) {
    const { entry, account, match, chosen } = item
    const id = entry.externalId
    if (plans.has(id)) continue
    const amount = signed(item)
    const date = isoDay(entry.date)
    const outgoing = amount < 0
    const origin = chosen ? ('escolha' as const) : ('identificador' as const)
    const candidates = chosen
      ? [chosen]
      : candidateAccounts(match!, account, cash.values(), input.business)

    const opposite = existing
      .filter(
        (row) =>
          !taken.has(row.id) &&
          row.accountId !== account.id &&
          row.amount === -amount &&
          daysApart(row.date, date) <= TRANSFER_DAY_WINDOW,
      )
      .sort((a, b) => daysApart(a.date, date) - daysApart(b.date, date))
    const looksLikeSide = (description: string) =>
      indicatesTransfer(description, account.name) || input.isOwnerText(description)
    const sides = opposite.filter(
      (row) => looksLikeSide(row.description) && (!chosen || row.accountId === chosen.id),
    )

    const pairWith = (row: (typeof existing)[number]): TransferPair => {
      const mine = {
        id,
        accountId: account.id,
        accountName: account.name,
        date,
        amount,
        description: entry.description,
      }
      return {
        externalId: id,
        outgoing,
        otherId: row.id,
        from: sideOf(outgoing ? mine : row),
        to: sideOf(outgoing ? row : mine),
        amountCents: entry.ledgerAmount,
      }
    }

    if (sides.length > 0) {
      const row = sides[0]!
      const other = cash.get(row.accountId)!
      const reconciled = row.txn.status === 'RECONCILED'
      let reason: PossibleTransferReason | null = reconciled ? 'OTHER_RECONCILED' : null
      // O dono escolheu a conta: vale o lançamento mais próximo dela.
      if (!reason && !chosen) {
        if (sides.length > 1 || !candidates.some((c) => c.id === other.id)) reason = 'AMBIGUOUS'
      }
      if (!reason && (await hasLinks(conc, userId, row.txn.id))) reason = 'REFUSED'
      if (!reason) {
        const outDate = outgoing ? entry.date : row.txn.date
        const status =
          entry.status === 'PENDING' || row.txn.status === 'PENDING' ? 'PENDING' : 'CLEARED'
        const changes = changesConferred(
          [
            { account: other, before: row.txn, after: { date: outDate, status } },
            { account, before: entry, after: { date: outDate, status } },
          ],
          limits,
        )
        if (changes && !periodAllowed()) reason = 'RECONCILED_PERIOD'
      }
      if (reason) {
        plans.set(id, {
          type: 'POSSIBLE',
          pairs: sides.slice(0, 5).map((side) => ({ ...pairWith(side), reason: reason! })),
        })
      } else {
        taken.add(row.id)
        plans.set(id, { type: 'CONVERT', pair: pairWith(row), origin })
      }
      continue
    }

    const partners = fresh.filter(
      (other) =>
        !plans.has(other.entry.externalId) &&
        other.entry.externalId !== id &&
        candidates.some((c) => c.id === other.account.id) &&
        signed(other) === -amount &&
        daysApart(isoDay(other.entry.date), date) <= TRANSFER_DAY_WINDOW &&
        looksLikeSide(other.entry.description),
    )
    const partner =
      partners.find((other) => isoDay(other.entry.date) === date) ?? partners[0] ?? null
    const partnerAccounts = new Set(partners.map((other) => other.account.id))
    const other =
      partnerAccounts.size === 1
        ? candidates.find((c) => c.id === partner!.account.id)!
        : candidates.length === 1
          ? candidates[0]!
          : null
    if (!other) {
      plans.set(id, {
        type: 'UNPAIRED',
        reason: candidates.length === 0 ? 'NO_CANDIDATE' : 'MANY_CANDIDATES',
      })
      continue
    }
    const second = partner && partner.account.id === other.id ? partner : null
    // Já há algo de mesmo valor lá: criar a outra perna poderia contar duas vezes.
    if (!chosen && !second && opposite.some((row) => row.accountId === other.id)) {
      plans.set(id, { type: 'UNPAIRED', reason: 'OTHER_SIDE_EXISTS' })
      continue
    }
    const outDate = !second || outgoing ? entry.date : second.entry.date
    const status = entry.status === 'PENDING' ? 'PENDING' : 'CLEARED'
    const blocked = [account, other].find((side) => {
      const until = limits.get(side.id)
      return (
        until !== undefined &&
        countsInPeriodLock(side.type ?? 'CHECKING', status) &&
        isoDay(outDate) <= isoDay(until)
      )
    })
    if (blocked && !periodAllowed()) {
      const plan = {
        type: 'PERIOD' as const,
        account: blocked,
        until: isoDay(limits.get(blocked.id)!),
      }
      plans.set(id, plan)
      if (second) plans.set(second.entry.externalId, plan)
      continue
    }
    const mine = {
      accountName: account.name,
      date: isoDay(outDate),
      description: entry.description,
    }
    const theirs = {
      accountName: other.name,
      date: isoDay(outDate),
      description: second?.entry.description ?? entry.description,
    }
    plans.set(id, {
      type: 'CREATE',
      other,
      partner: second,
      origin,
      pair: {
        externalId: id,
        outgoing,
        otherId: null,
        from: outgoing ? mine : theirs,
        to: outgoing ? theirs : mine,
        amountCents: entry.ledgerAmount,
      },
    })
    if (second) plans.set(second.entry.externalId, { type: 'PARTNER' })
  }
  return { plans, taken }
}
