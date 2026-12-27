import {
  countsInPeriodLock,
  isLedgerError,
  periodAllowed,
  runWithPeriodGate,
  type CreateTransactionInput,
} from '@/server/modules/ledger'
import { MatchingError } from '@/server/modules/matching'
import {
  NO_IDENTIFIERS,
  hasIdentifiers,
} from '@/server/modules/owner-identifiers/domain/identifiers'

import { cardBrandOf, isCardPaymentLine } from '../domain/card-payment'
import { findDaySum } from '../domain/day-sum'
import { matchByContent, type ContentEntry } from '../domain/duplicates'
import {
  MAX_ENTRIES_PER_BATCH,
  REFUND_TAG,
  batchFingerprint,
  isValidSource,
  nameKey,
  planEntries,
  type EntryIssue,
  type ImportEntryInput,
  type PlannedEntry,
} from '../domain/entries'
import { ImportError } from '../domain/errors'
import { matchOwner, scrubOwner, scrubResult, type OwnerMatch } from '../domain/owner-match'
import { REFUND_WINDOW_DAYS, pairRefunds, type RefundSide } from '../domain/refund-pair'
import type {
  ExistingEntry,
  ImportAccountRef,
  ImportCategoryRef,
  ImportContext,
  ImportBatchOrigin,
  ImportDeps,
  MergeLogEntry,
  NewImportAccount,
  NewImportCategory,
} from './ports'
import {
  adoptAsTransfer,
  cardAccounts,
  createAsCardPayment,
  createAsTransfer,
  createOwnTransfer,
  payableCards,
  planPayments,
  planTransfers,
  type CardCandidate,
  type PaymentPlan,
  type PendingPaymentReason,
  type PossibleTransferReason,
  type RecordMerge,
  type SettleItem,
  type TransferPair,
  type TransferPlans,
} from './settle'
import {
  candidateAccounts,
  eligibleAccounts,
  planOwnTransfers,
  type ExistingSide,
  type OwnItem,
  type OwnPlan,
  type UnpairedReason,
} from './settle-own'

export interface ImportEntriesInput {
  /** Rótulo estável da origem, em kebab-case (ex.: `fatura-cartao-2027-01`). */
  source: string
  entries: ImportEntryInput[]
  /** Contas a criar se ainda não existirem (pelo nome). */
  accounts?: NewImportAccount[]
  /** Categorias a criar se ainda não existirem (pelo nome). */
  categories?: NewImportCategory[]
  /** Só valida e conta, sem gravar nada. */
  dryRun?: boolean
  /** Preenchido pela importação de arquivo: tipo, conta e rótulo do lote no histórico. */
  batch?: ImportBatchOrigin
  /**
   * `externalId` dos duplicados por conteúdo a gravar mesmo assim (compra legítima repetida).
   * Não vale para a chave de importação: reenviar o mesmo item nunca duplica.
   */
  forceDuplicates?: readonly string[]
  /**
   * `externalId` dos possíveis duplicados a gravar (FC2-EX-20); sem confirmação não entram.
   * `forceDuplicates` também confirma.
   */
  confirmPossibleDuplicates?: readonly string[]
  /** `externalId` das saídas que o arquivo marca como pagamento de fatura. */
  cardPaymentIds?: readonly string[]
  /** Linhas cuja contraparte é o dono, já decididas sobre o texto original do arquivo. */
  ownerMatches?: ReadonlyMap<string, OwnerMatch>
  /**
   * Conta da outra ponta escolhida pelo dono (nome ou id): grava a linha como transferência
   * (FC2-EX-21).
   */
  transferAccounts?: ReadonlyArray<TransferChoice>
  /** Quantos possíveis duplicados pular na listagem (ela vem em páginas de 100). */
  possibleDuplicatesOffset?: number
}

export interface TransferChoice {
  externalId: string
  account: string
  /** Lançamento já gravado que vira uma das pontas, em vez de criar outra. */
  convertTransactionId?: string
  /** O que já existe na outra conta é outro movimento: cria a transferência mesmo assim. */
  separate?: boolean
}

export interface ImportEntriesResult {
  dryRun: boolean
  source: string
  /** Lote desta gravação; `null` na simulação e quando nada novo foi gravado. */
  batchId: string | null
  /** Lote anterior com este mesmo conteúdo, quando nada novo foi gravado. */
  previousBatchId: string | null
  /** Explica por que não há lote a desfazer, ou que o lote já tinha lançamentos. */
  notice: string | null
  total: number
  imported: number
  duplicates: number
  /** Lançamentos gravados sem categoria (ficam marcados para revisão). */
  uncategorized: number
  issues: EntryIssue[]
  createdAccounts: string[]
  createdCategories: string[]
  /** Contas citadas que não existem (quando há alguma, nada é gravado). */
  unknownAccounts: string[]
  unknownCategories: string[]
  period: { from: string; to: string } | null
  /** Lançamentos que confirmaram um previsto em vez de duplicar. */
  matchedPlanned: number
  /** Casos ambíguos: o dono escolhe com `casar_lancamento_com_previsto`. */
  pendingMatches: PendingMatch[]
  /** Os que não serão (ou não foram) gravados por já existirem; no máximo 100. */
  duplicateEntries: DuplicateEntry[]
  /**
   * Parecidos com o que já está gravado (mesmo valor no dia, ou soma de lançamentos do dia): só
   * entram confirmados (`confirmed`); no máximo 100.
   */
  possibleDuplicates: PossibleDuplicate[]
  /** Quantos são ao todo, antes do corte da lista. */
  possibleDuplicatesTotal: number
  /** Há mais depois desta página (`possibleDuplicatesOffset`). */
  possibleDuplicatesHasMore: boolean
  /**
   * Centavos, soma em módulo das linhas que não foram (ou não serão) gravadas nem são
   * duplicado certo: o quanto o saldo pode diferir do banco.
   */
  leftOutCents: number
  /** Linhas cuja gravação falhou. */
  failedEntries: Array<ImportedLine & { message: string }>
  /** Quantos ficaram de fora por serem possíveis duplicados sem confirmação. */
  skippedByPossibleDuplicate: number
  /** Gravados (na simulação, serão) como transferência entre contas do dono. */
  recognizedTransfers: ImportedTransfer[]
  /** Pares que o dono confirma com `aplicar_sugestao_de_transferencia`. */
  possibleTransfers: Array<
    ImportedTransfer & {
      reason: PossibleTransferReason
      written: boolean
      amountSigned: number
      /** Lançamentos já gravados envolvidos. */
      existing?: ExistingSide[]
    }
  >
  /**
   * Falam em transferência sem par. `written: false`: contraparte é o dono e a outra conta não é
   * certa, então ficaram de fora.
   */
  unpairedTransfers: UnpairedTransfer[]
  /** Gravados (na simulação, serão) como pagamento de fatura. */
  recognizedCardPayments: ImportedCardPayment[]
  /** Pagamento de cartão que não foi gravado: o dono usa `pagar_fatura`. */
  pendingCardPayments: PendingCardPayment[]
  /** Estornos vinculados à compra que desfazem. */
  linkedRefunds: LinkedRefund[]
  /** Estornos cuja compra está conferida: não vinculados (FC2-EX-21). */
  possibleRefunds: LinkedRefund[]
  /** Há cadastro de identificadores do dono. */
  ownerConfigured: boolean
  /**
   * Itens que mudam saldo já conferido (FC2-EX-19), gravados ou não; na simulação, também os
   * duplicados forçáveis que mudariam. No máximo 100.
   */
  reconciledPeriodEntries: ReconciledPeriodEntry[]
  /** Quantos são ao todo, antes do corte da lista. */
  reconciledPeriodTotal: number
  /** Quantos deles ficaram (ou ficariam) de fora por falta de liberação. */
  skippedByReconciledPeriod: number
}

export interface ReconciledPeriodEntry {
  externalId: string
  date: string
  /** Centavos, assinado. */
  amountCents: number
  description: string
  account: string
  reconciledUntil: string
  /** Duplicado por conteúdo: além da liberação, precisa ir em `forceDuplicates`. */
  needsForce?: true
}

export interface DuplicateEntry {
  externalId: string
  date: string
  /** Centavos, assinado. */
  amountCents: number
  description: string
  /** Lançamento já gravado; `null` quando reconhecido só pela chave de importação. */
  transactionId: string | null
  /** `true`: reconhecido pelo conteúdo, pode ir em `forceDuplicates`. */
  forceable: boolean
  /** Por que já existe, quando não é a mesma linha. */
  reason?: 'TRANSFER_LEG' | 'CARD_PAYMENT'
}

export interface PossibleDuplicate extends Omit<DuplicateEntry, 'reason'> {
  reason: 'SAME_AMOUNT' | 'DAY_SUM' | 'CARD_PAYMENT_NEAR_DATE' | 'TRANSFER_LEG_NEAR_DATE'
  /** O que motivou a suspeita; `transactionId` é o primeiro. */
  existing: Array<{ transactionId: string; date: string; amountCents: number; description: string }>
  confirmed: boolean
}

export interface ImportedLine {
  externalId: string
  date: string
  /** Centavos, assinado. */
  amountCents: number
  description: string
  account: string
}

export interface ImportedTransfer extends TransferPair {
  /** Ids das pernas; `null` onde ainda não foi gravada. */
  outgoingId: string | null
  incomingId: string | null
  /** `par`: os dois lados existiam; `identificador`: cadastro do dono; `escolha`: do dono. */
  origin: 'par' | 'identificador' | 'escolha'
}

export interface UnpairedTransfer extends ImportedLine {
  written: boolean
  reason: UnpairedReason | null
  /** Contas que podem ser a outra ponta. */
  candidates: Array<{ id: string; accountName: string }>
  /** Lançamentos de mesmo valor que podem ser a outra ponta. */
  existing?: ExistingSide[]
}

export interface ImportedCardPayment extends ImportedLine {
  card: string
  statementId: string
  statementKey: string
  transactionId: string | null
}

export interface PendingCardPayment extends ImportedLine {
  reason: PendingPaymentReason
  candidates: CardCandidate[]
}

export interface LinkedRefund extends ImportedLine {
  purchase: {
    /** `null` quando a compra é do próprio lote e ainda não foi gravada. */
    transactionId: string | null
    date: string
    description: string
  }
}

const MAX_LISTED_DUPLICATES = 100

export interface PendingMatch {
  transactionId: string
  candidates: Array<{ id: string; name: string; date: string; amount: number }>
}

function resolveCategory(
  byKey: Map<string, ImportCategoryRef>,
  byName: Map<string, ImportCategoryRef[]>,
  ref: string,
  wanted: 'INCOME' | 'EXPENSE',
): ImportCategoryRef | null {
  const exact = byKey.get(ref)
  if (exact) return exact
  const named = byName.get(ref) ?? []
  return named.find((category) => category.type === wanted) ?? named[0] ?? null
}

function indexCategories(categories: readonly ImportCategoryRef[]) {
  const byKey = new Map(categories.map((category) => [category.key, category]))
  const byName = new Map<string, ImportCategoryRef[]>()
  for (const category of categories) {
    const key = nameKey(category.name)
    byName.set(key, [...(byName.get(key) ?? []), category])
  }
  return { byKey, byName }
}

/**
 * Regras do dono sobre os lançamentos a gravar, na ordem de `entries`. Falha nas regras não
 * derruba a importação.
 */
async function classifyEntries(
  deps: ImportDeps,
  userId: string,
  entries: readonly PlannedEntry[],
  accountId: (entry: PlannedEntry) => string,
  categoryId: (entry: PlannedEntry) => string | null,
  write: boolean,
) {
  if (!deps.rules || entries.length === 0) return []
  try {
    return await deps.rules.classify(
      userId,
      entries.map((entry) => ({
        description: entry.description,
        amountCents: entry.ledgerAmount,
        accountId: accountId(entry),
        kind: entry.ledgerKind,
        categoryId: categoryId(entry),
      })),
      { resolveMerchants: write },
    )
  } catch (error) {
    console.error('[imports] regras falharam:', error instanceof Error ? error.name : 'unknown')
    return []
  }
}

const signedAmount = (entry: PlannedEntry) =>
  entry.ledgerKind === 'EXPENSE' ? 0 - entry.ledgerAmount : entry.ledgerAmount

/**
 * O que já entrou por outro caminho (FC2-EX-14). O lote de arquivo compara com qualquer
 * lançamento da conta; o lote normalizado só trata como o mesmo o que veio de arquivo, porque
 * entre lotes normalizados `externalId` diferente é lançamento diferente. O criado por tela ou
 * tool levanta suspeita nos dois (FC2-EX-20). Previstos ficam para o matching.
 */
async function findContentDuplicates(
  deps: ImportDeps,
  userId: string,
  planned: readonly PlannedEntry[],
  hashed: ReadonlySet<string>,
  accountId: (entry: PlannedEntry) => string | undefined,
  fromFileBatch: boolean,
  paymentLike: ReadonlySet<number>,
  /** Linhas que podem ser a perna de uma transferência já criada, com as contas aceitas. */
  legLike: ReadonlyMap<number, ReadonlySet<string> | null>,
  cashIds: readonly string[],
  clean: (text: string) => string,
  /** Linhas cujo lançamento a converter o dono já indicou: sem comparação de conteúdo. */
  decided: ReadonlySet<number>,
) {
  const incoming: Array<{ index: number; entry: ContentEntry }> = []
  planned.forEach((item, index) => {
    const id = accountId(item)
    if (!id || item.status === 'PLANNED' || hashed.has(item.importHash)) return
    incoming.push({
      index,
      entry: {
        accountId: id,
        date: item.date,
        amount: signedAmount(item),
        descriptions: [clean(item.description)],
        notes: item.notes,
      },
    })
  })
  const paid = new Map<number, ExistingEntry>()
  const daySum = new Map<number, string[]>()
  const period = periodOf(planned)
  const accountIds = [...new Set(planned.flatMap((entry) => accountId(entry) ?? []))]
  const rows: ExistingEntry[] =
    period && accountIds.length > 0
      ? await deps.batches.listEntries(userId, {
          accountIds,
          // Folga para o estorno achar a compra.
          from: new Date(period.from.getTime() - REFUND_WINDOW_DAYS * DAY_MS),
          to: period.to,
        })
      : []

  // Pagamento de fatura já registrado (ex.: por `pagar_fatura`) e perna de transferência já
  // criada são o mesmo movimento: certo só no mesmo dia e sem nenhuma linha ter consumido o
  // existente (a chave de importação é o carimbo). Data vizinha vira possível duplicado.
  const claimed = new Set<string>()
  const legs = new Map<number, ExistingEntry>()
  const around = async (ids: readonly string[], wanted: boolean) =>
    wanted && period && ids.length > 0
      ? deps.batches.listEntries(userId, {
          accountIds: ids,
          from: new Date(period.from.getTime() - DAY_MS),
          to: new Date(period.to.getTime() + DAY_MS),
        })
      : []
  const paymentRows = await around(accountIds, paymentLike.size > 0)
  const legRows = await around(cashIds, legLike.size > 0)
  const apart = (a: Date, b: Date) => Math.abs(Date.parse(isoDay(a)) - Date.parse(isoDay(b)))
  const otherAccount = (leg: ExistingEntry) =>
    legRows.find((row) => row.transferId === leg.transferId && row.id !== leg.id)?.accountId
  const usable = (row: ExistingEntry, entry: ContentEntry, slack: number) =>
    !claimed.has(row.id) &&
    row.status !== 'PLANNED' &&
    row.accountId === entry.accountId &&
    row.amount === entry.amount &&
    apart(row.date, entry.date) <= slack
  const findPayment = (entry: ContentEntry, slack: number, consumed: boolean) =>
    paymentRows.find(
      (row) =>
        row.kind === 'CARD_PAYMENT' &&
        Boolean(row.importHash) === consumed &&
        !(row.importHash && hashed.has(row.importHash)) &&
        usable(row, entry, slack),
    )
  const findLeg = (index: number, entry: ContentEntry, slack: number, consumed: boolean) => {
    const accepted = legLike.get(index)
    if (accepted === undefined) return undefined
    return legRows.find((row) => {
      if (row.kind !== 'TRANSFER' || !row.transferId) return false
      if (Boolean(row.importHash) !== consumed) return false
      if (row.importHash && hashed.has(row.importHash)) return false
      if (!usable(row, entry, slack)) return false
      const other = otherAccount(row)
      return other !== undefined && (accepted === null || accepted.has(other))
    })
  }
  for (const { index, entry } of incoming) {
    if (paymentLike.has(index)) {
      const found = findPayment(entry, 0, false)
      if (found) {
        claimed.add(found.id)
        paid.set(index, found)
        continue
      }
    }
    const leg = findLeg(index, entry, 0, false)
    if (leg) {
      claimed.add(leg.id)
      legs.set(index, leg)
    }
  }

  // Linha do dono já gravada como lançamento comum, com a mesma descrição (FC2-EX-21).
  const unclaimed = incoming.filter(
    ({ index }) => !paid.has(index) && !legs.has(index) && !decided.has(index),
  )
  const recorded = matchByContent(
    unclaimed.filter(({ index }) => legLike.has(index)),
    rows
      .filter(
        (row) =>
          !claimed.has(row.id) &&
          row.status !== 'PLANNED' &&
          (row.kind === 'EXPENSE' || row.kind === 'INCOME') &&
          !(row.importHash && hashed.has(row.importHash)) &&
          !(row.seriesId !== null && row.source === 'RECURRING' && row.importHash === null),
      )
      .map((row) => ({
        ...row,
        descriptions: [row.description, row.rawDescription].map((text) =>
          text === null ? null : clean(text),
        ),
      })),
  ).same
  for (const id of recorded.values()) claimed.add(id)

  const candidates = rows
    .filter(
      (row) =>
        !claimed.has(row.id) &&
        row.status !== 'PLANNED' &&
        // Ajuste de saldo não é movimento; o estorno é.
        !(row.kind === 'ADJUSTMENT' && !row.tags?.includes(REFUND_TAG)) &&
        // Entre lotes normalizados não há suspeita.
        (fromFileBatch || row.fromFile || row.source !== 'IMPORT') &&
        // Já consumido pela chave de importação deste lote.
        !(row.importHash && hashed.has(row.importHash)) &&
        // Ocorrência de série ainda à espera da cobrança: quem casa é o matching (ADR-020).
        !(row.seriesId !== null && row.source === 'RECURRING' && row.importHash === null),
    )
    .map((row) => ({
      ...row,
      descriptions: [row.description, row.rawDescription].map((text) =>
        text === null ? null : clean(text),
      ),
      onlyPossible: !fromFileBatch && !row.fromFile,
    }))
  const open = unclaimed.filter(({ index }) => !recorded.has(index))
  const content = matchByContent(open, candidates)

  // O que sobrou pode ser um valor lançado dividido no mesmo dia.
  const used = new Set([...content.same.values(), ...content.possible.values()])
  for (const { index, entry } of open) {
    if (content.same.has(index) || content.possible.has(index)) continue
    const parts = findDaySum(
      entry.amount,
      candidates.filter(
        (row) =>
          !used.has(row.id) &&
          row.accountId === entry.accountId &&
          isoDay(row.date) === isoDay(entry.date),
      ),
    )
    if (!parts) continue
    for (const part of parts) used.add(part.id)
    daySum.set(
      index,
      parts.map((part) => part.id),
    )
  }

  // Pagamento ou perna em data vizinha (ou, no mesmo dia, já consumido por outra linha, que o
  // conteúdo não pegou): suspeita, nunca certeza. Cada existente segura no máximo uma linha.
  const near = new Map<number, { id: string; reason: PossibleDuplicate['reason'] }>()
  for (const { index, entry } of open) {
    if (content.same.has(index) || content.possible.has(index) || daySum.has(index)) continue
    const payment = paymentLike.has(index)
      ? (findPayment(entry, DAY_MS, false) ?? findPayment(entry, 0, true))
      : undefined
    const found =
      payment && !used.has(payment.id)
        ? payment
        : (findLeg(index, entry, DAY_MS, false) ?? findLeg(index, entry, 0, true))
    if (!found || used.has(found.id)) continue
    claimed.add(found.id)
    near.set(index, {
      id: found.id,
      reason:
        apart(found.date, entry.date) === 0
          ? 'SAME_AMOUNT'
          : found.kind === 'CARD_PAYMENT'
            ? 'CARD_PAYMENT_NEAR_DATE'
            : 'TRANSFER_LEG_NEAR_DATE',
    })
  }
  return { ...content, daySum, paid, legs, near, recorded, rows: [...rows], paymentRows, legRows }
}

const DAY_MS = 86_400_000
const isoDay = (date: Date) => date.toISOString().slice(0, 10)

function periodOf(planned: readonly PlannedEntry[]) {
  if (planned.length === 0) return null
  const times = planned.map((entry) => entry.date.getTime())
  return { from: new Date(Math.min(...times)), to: new Date(Math.max(...times)) }
}

const periodEntry = (
  entry: PlannedEntry,
  account: string,
  reconciledUntil: string,
  needsForce: boolean,
): ReconciledPeriodEntry => ({
  externalId: entry.externalId,
  date: entry.date.toISOString().slice(0, 10),
  amountCents: signedAmount(entry),
  description: entry.description,
  account,
  reconciledUntil,
  ...(needsForce ? { needsForce: true as const } : {}),
})

const lineOf = ({ entry, account }: SettleItem): ImportedLine => ({
  externalId: entry.externalId,
  date: isoDay(entry.date),
  amountCents: signedAmount(entry),
  description: entry.description,
  account: account.name,
})

const paymentNotice = (
  item: SettleItem,
  plan: Extract<PaymentPlan, { pay: true }>,
  transactionId: string | null,
): ImportedCardPayment => ({
  ...lineOf(item),
  card: plan.card,
  statementId: plan.statementId,
  statementKey: plan.statementKey,
  transactionId,
})

/** Sem as pernas gravadas, os ids são o do outro lado e o do item, se ele já entrou. */
const transferNotice = (
  pair: TransferPair,
  legs: { outgoingId: string; incomingId: string } | null,
  createdId: string | null = null,
  origin: ImportedTransfer['origin'] = 'par',
): ImportedTransfer => ({
  origin,
  externalId: pair.externalId,
  outgoing: pair.outgoing,
  otherId: pair.otherId,
  from: pair.from,
  to: pair.to,
  amountCents: pair.amountCents,
  outgoingId: legs?.outgoingId ?? (pair.outgoing ? createdId : pair.otherId),
  incomingId: legs?.incomingId ?? (pair.outgoing ? pair.otherId : createdId),
})

/**
 * Estorno de conta (não de cartão, que tem regra própria, FC2-EX-16) com a compra que ele desfaz,
 * já gravada ou do próprio lote.
 */
function pairImportedRefunds(
  open: readonly PlannedEntry[],
  rows: readonly ExistingEntry[],
  accounts: ReadonlyMap<string, ImportAccountRef>,
) {
  const sideOf = (entry: PlannedEntry, key: string): RefundSide[] => {
    const account = accounts.get(entry.accountKey)
    if (!account || account.type === 'CREDIT_CARD' || entry.status === 'PLANNED') return []
    return [
      {
        key,
        accountId: account.id,
        date: entry.date,
        amount: entry.ledgerAmount,
        descriptions: [entry.description],
      },
    ]
  }
  const refunded = new Set(
    rows.flatMap((row) => [
      ...(row.refundOfId ? [row.refundOfId] : []),
      ...(row.hasRefundPart ? [row.id] : []),
    ]),
  )
  const reconciled = new Set(
    rows.filter((row) => row.status === 'RECONCILED').map((row) => `id:${row.id}`),
  )
  const refunds = open.flatMap((entry) =>
    entry.ledgerKind === 'ADJUSTMENT' && entry.tags.includes(REFUND_TAG)
      ? sideOf(entry, entry.externalId)
      : [],
  )
  const purchases: RefundSide[] = [
    ...rows
      .filter((row) => row.kind === 'EXPENSE' && row.status !== 'PLANNED' && !refunded.has(row.id))
      .map((row) => ({
        key: `id:${row.id}`,
        accountId: row.accountId,
        date: row.date,
        amount: -row.amount,
        descriptions: [row.description, row.rawDescription],
      })),
    ...open.flatMap((entry) =>
      entry.ledgerKind === 'EXPENSE' ? sideOf(entry, `new:${entry.externalId}`) : [],
    ),
  ]
  const found = new Map<
    string,
    {
      purchase: LinkedRefund['purchase']
      purchaseExternalId: string | null
      /** A compra está conferida: não vincular. */
      reconciled: boolean
    }
  >()
  for (const [refund, key] of pairRefunds(refunds, purchases)) {
    const purchase = purchases.find((item) => item.key === key)!
    const isNew = key.startsWith('new:')
    found.set(refund, {
      purchaseExternalId: isNew ? key.slice(4) : null,
      reconciled: reconciled.has(key),
      purchase: {
        transactionId: isNew ? null : key.slice(3),
        date: isoDay(purchase.date),
        description: purchase.descriptions[0]!,
      },
    })
  }
  return found
}

/**
 * Lista em `result` os itens novos que mudariam saldo conferido e devolve os hashes a não gravar
 * (nenhum, com a liberação). Na simulação lista também os duplicados forçáveis, para a liberação
 * ser oferecida antes de o dono marcá-los. Conta criada pelo lote ainda não tem conferência.
 */
async function separateReconciled(
  deps: ImportDeps,
  userId: string,
  planned: readonly PlannedEntry[],
  existing: ReadonlySet<string>,
  sameContent: ReadonlySet<number>,
  accounts: ReadonlyMap<string, ImportAccountRef>,
  result: ImportEntriesResult,
): Promise<Set<string>> {
  const withheld = new Set<string>()
  if (!deps.reconciledUntil) return withheld
  const accountIds = new Set(planned.flatMap((entry) => accounts.get(entry.accountKey)?.id ?? []))
  if (accountIds.size === 0) return withheld
  const limits = await deps.reconciledUntil(userId, [...accountIds])
  planned.forEach((entry, index) => {
    const account = accounts.get(entry.accountKey)
    if (!account || !countsInPeriodLock(account.type ?? 'CHECKING', entry.status)) return
    const duplicated = existing.has(entry.importHash)
    const needsForce = sameContent.has(index)
    if (duplicated && !(result.dryRun && needsForce)) return
    const until = limits.get(account.id)?.toISOString().slice(0, 10)
    if (!until || entry.date.toISOString().slice(0, 10) > until) return
    result.reconciledPeriodEntries.push(periodEntry(entry, account.name, until, needsForce))
    if (!duplicated && !periodAllowed()) withheld.add(entry.importHash)
  })
  result.skippedByReconciledPeriod = withheld.size
  return withheld
}

/** Conta o total e corta a lista; os que dependem de forçar vêm primeiro, para não sumirem. */
function capPeriodEntries(result: ImportEntriesResult): ImportEntriesResult {
  result.reconciledPeriodTotal = result.reconciledPeriodEntries.length
  result.reconciledPeriodEntries.sort((a, b) => Number(!!b.needsForce) - Number(!!a.needsForce))
  result.reconciledPeriodEntries.splice(MAX_LISTED_DUPLICATES)
  return result
}

/** Pós-gravação: previstos absorvem os lançamentos reais. Falha não desfaz o que entrou. */
async function matchCreated(
  deps: ImportDeps,
  userId: string,
  ids: readonly string[],
  result: ImportEntriesResult,
  record: RecordMerge,
): Promise<MergeLogEntry[]> {
  const merged: MergeLogEntry[] = []
  if (!deps.matchPlanned) return merged
  for (const id of ids) {
    try {
      const outcome = await deps.matchPlanned(userId, id)
      if (outcome.applied) {
        result.matchedPlanned += 1
        const absorbed: MergeLogEntry = {
          type: 'PLANNED_ABSORBED',
          transactionId: outcome.transactionId,
          removedId: outcome.originalTransactionId,
        }
        merged.push(absorbed)
        await record([absorbed])
      } else if (outcome.status === 'AMBIGUOUS') {
        result.pendingMatches.push({
          transactionId: outcome.transactionId,
          candidates: outcome.candidates.map(({ id, name, date, amount }) => ({
            id,
            name,
            date,
            amount,
          })),
        })
      }
    } catch (error) {
      console.error('[imports] matching de previsto falhou', (error as Error).name)
    }
  }
  return merged
}

/**
 * Importa um lote já normalizado: cria o que falta de contas e categorias, ignora o que já
 * entrou (mesmo `source` + `externalId`) e grava o resto pelo ledger, um lançamento por vez,
 * de modo que o saldo em cache acompanhe. Reenviar o mesmo lote não duplica nada.
 */
export async function importEntries(
  deps: ImportDeps,
  ctx: ImportContext,
  input: ImportEntriesInput,
): Promise<ImportEntriesResult> {
  const source = input.source.trim()
  if (!isValidSource(source)) {
    throw new ImportError(
      'IMPORT_INVALID_SOURCE',
      'source deve estar em kebab-case, só com letras minúsculas, números e hífen.',
    )
  }
  if (input.entries.length === 0) {
    throw new ImportError('IMPORT_EMPTY', 'O lote não tem lançamentos.')
  }
  if (input.entries.length > MAX_ENTRIES_PER_BATCH) {
    throw new ImportError(
      'IMPORT_TOO_LARGE',
      `O lote passa de ${MAX_ENTRIES_PER_BATCH} lançamentos: divida em partes.`,
    )
  }

  const dryRun = input.dryRun ?? false
  const { planned, issues } = planEntries(source, input.entries)
  const identifiers = (await deps.ownerIdentifiers?.(ctx.userId)) ?? NO_IDENTIFIERS
  const ownerConfigured = hasIdentifiers(identifiers)
  const clean = (text: string) => (ownerConfigured ? scrubOwner(text, identifiers) : text)
  // Sobre o texto recebido, antes de qualquer corte; o arquivo já vem decidido.
  const matches = new Map<string, OwnerMatch>(input.ownerMatches ?? [])
  if (ownerConfigured) {
    for (const entry of input.entries) {
      const found = matchOwner(entry.description ?? '', identifiers)
      const id = entry.externalId?.trim()
      if (found && id && !matches.has(id)) matches.set(id, found)
    }
  }
  for (const entry of planned) entry.description = clean(entry.description)
  // Na resposta, o identificador de linha do dono não carrega a descrição.
  // A chave de linha de arquivo traz um pedaço da descrição; a do lote é de quem a enviou.
  const carriesName = (id: string) =>
    input.batch !== undefined || scrubOwner(id, identifiers, { anywhere: true }) !== id
  const alias = new Map<string, string>(
    planned
      .filter((entry) => matches.has(entry.externalId) && carriesName(entry.externalId))
      .map((entry) => [entry.externalId, `proprio-${entry.importHash.slice(0, 20)}`] as const),
  )
  const byAlias = new Map([...alias].map(([id, name]) => [name, id] as const))
  const internal = (id: string) => byAlias.get(id.trim()) ?? id.trim()
  const respond = (value: ImportEntriesResult): ImportEntriesResult => {
    const capped = capPeriodEntries(value)
    if (ownerConfigured) scrubResult(capped, identifiers, alias)
    return capped
  }
  const period = periodOf(planned)
  const result: ImportEntriesResult = {
    dryRun,
    source,
    batchId: null,
    previousBatchId: null,
    notice: null,
    total: input.entries.length,
    imported: 0,
    duplicates: 0,
    uncategorized: 0,
    issues,
    createdAccounts: [],
    createdCategories: [],
    unknownAccounts: [],
    unknownCategories: [],
    matchedPlanned: 0,
    pendingMatches: [],
    duplicateEntries: [],
    possibleDuplicates: [],
    possibleDuplicatesTotal: 0,
    possibleDuplicatesHasMore: false,
    leftOutCents: 0,
    failedEntries: [],
    skippedByPossibleDuplicate: 0,
    recognizedTransfers: [],
    possibleTransfers: [],
    unpairedTransfers: [],
    recognizedCardPayments: [],
    pendingCardPayments: [],
    linkedRefunds: [],
    possibleRefunds: [],
    ownerConfigured,
    reconciledPeriodEntries: [],
    reconciledPeriodTotal: 0,
    skippedByReconciledPeriod: 0,
    period: period
      ? { from: period.from.toISOString().slice(0, 10), to: period.to.toISOString().slice(0, 10) }
      : null,
  }

  // ---- contas -------------------------------------------------------------------------
  const accounts = new Map<string, ImportAccountRef>()
  for (const account of await deps.accounts.list(ctx.userId)) {
    accounts.set(nameKey(account.name), account)
  }
  const accountsToCreate = new Map<string, NewImportAccount>()
  for (const account of input.accounts ?? []) {
    const key = nameKey(account.name)
    if (!accounts.has(key)) accountsToCreate.set(key, account)
  }
  const neededAccounts = new Set(planned.map((entry) => entry.accountKey))
  result.unknownAccounts = [...neededAccounts].filter(
    (key) => !accounts.has(key) && !accountsToCreate.has(key),
  )
  if (result.unknownAccounts.length > 0) return respond(result)

  // ---- conta escolhida pelo dono -------------------------------------------------------
  const chosen = new Map<string, ImportAccountRef>()
  const choices = new Map<string, TransferChoice>()
  for (const choice of input.transferAccounts ?? []) {
    const id = internal(choice.externalId)
    const entry = planned.find((item) => item.externalId === id)
    const own = entry ? accounts.get(entry.accountKey) : undefined
    const target =
      own &&
      eligibleAccounts(accounts.values(), own.id).find(
        (account) =>
          account.id === choice.account || nameKey(account.name) === nameKey(choice.account),
      )
    if (!entry || !own || own.type === 'CREDIT_CARD' || !target) {
      throw new ImportError(
        'IMPORT_INVALID_TRANSFER_ACCOUNT',
        'Transferência: informe o identificador de uma linha de conta deste lote e outra conta sua, ativa e que não seja cartão.',
      )
    }
    chosen.set(id, target)
    choices.set(id, choice)
  }
  const accountType = (entry: PlannedEntry) =>
    accounts.get(entry.accountKey)?.type ?? accountsToCreate.get(entry.accountKey)?.type
  /** Nunca vira gasto nem renda: transferência ou fica de fora. */
  const isOwn = (entry: PlannedEntry) =>
    chosen.has(entry.externalId) ||
    (matches.has(entry.externalId) && accountType(entry) !== 'CREDIT_CARD')

  // ---- categorias ---------------------------------------------------------------------
  let categoryIndex = indexCategories(await deps.categories.list(ctx.userId))
  const categoriesToCreate = (input.categories ?? []).filter(
    (category) => !categoryIndex.byName.has(nameKey(category.name)),
  )
  const willExist = new Set(categoriesToCreate.map((category) => nameKey(category.name)))
  result.unknownCategories = [
    ...new Set(
      planned
        .map((entry) => entry.categoryRef)
        .filter(
          (ref): ref is string =>
            ref !== null &&
            !categoryIndex.byKey.has(ref) &&
            !categoryIndex.byName.has(ref) &&
            !willExist.has(ref),
        ),
    ),
  ]

  const hashes = planned.map((entry) => entry.importHash)
  const hashed = await deps.batches.existingHashes(ctx.userId, hashes)
  const accountOf = (entry: PlannedEntry) => accounts.get(entry.accountKey)
  /** Lançamento já acontecido em conta que não é cartão. */
  const settleable = (entry: PlannedEntry): SettleItem | null => {
    const account = accountOf(entry)
    if (!account || account.type === 'CREDIT_CARD') return null
    return entry.status === 'PLANNED' ? null : { entry, account }
  }

  // ---- pagamento de cartão: quais saídas são --------------------------------------------
  const cards = cardAccounts(accounts.values())
  const marked = new Set((input.cardPaymentIds ?? []).map(internal))
  const paymentCards = new Map<number, ImportAccountRef[]>()
  planned.forEach((entry, index) => {
    if (entry.ledgerKind !== 'EXPENSE' || !settleable(entry) || isOwn(entry)) return
    const isMarked =
      marked.has(entry.externalId) ||
      (deps.conciliation !== undefined && isCardPaymentLine(entry.description))
    const found =
      isMarked || deps.conciliation ? payableCards(entry.description, isMarked, cards) : null
    if (found) paymentCards.set(index, found)
  })

  // ---- quais linhas podem ser uma perna já criada ---------------------------------------
  const business = new Set<string>()
  if (planned.some(isOwn)) {
    for (const account of accounts.values()) {
      if (account.type === 'BUSINESS') business.add(account.id)
    }
    for (const id of (await deps.businessAccountIds?.(ctx.userId)) ?? []) business.add(id)
  }
  const legLike = new Map<number, ReadonlySet<string> | null>()
  planned.forEach((entry, index) => {
    const account = accountOf(entry)
    if (!account || account.type === 'CREDIT_CARD' || !isOwn(entry)) return
    const target = chosen.get(entry.externalId)
    const match = matches.get(entry.externalId)!
    // A perna já existe: conta sem marca não é descartada pela instituição que a linha cita.
    const candidates = target
      ? [target]
      : [
          ...candidateAccounts(match, account, accounts.values(), business),
          ...candidateAccounts(
            { ...match, institution: null },
            account,
            accounts.values(),
            business,
          ).filter((candidate) => !cardBrandOf(candidate)),
        ]
    // Sem candidata (ex.: banco que não reconhecemos), a perna já criada vale por si.
    legLike.set(index, candidates.length > 0 ? new Set(candidates.map((c) => c.id)) : null)
  })
  const cashIds = [...accounts.values()].filter((a) => a.type !== 'CREDIT_CARD').map((a) => a.id)

  const decided = new Set(
    planned.flatMap((entry, index) => {
      const choice = choices.get(entry.externalId)
      return choice?.convertTransactionId || choice?.separate ? [index] : []
    }),
  )
  const content = await findContentDuplicates(
    deps,
    ctx.userId,
    planned,
    hashed,
    (entry) => accountOf(entry)?.id,
    input.batch !== undefined,
    new Set(paymentCards.keys()),
    legLike,
    cashIds,
    clean,
    decided,
  )
  const existing = new Set(hashed)
  const force = new Set((input.forceDuplicates ?? []).map(internal))
  const confirm = new Set([...force, ...(input.confirmPossibleDuplicates ?? []).map(internal)])
  const forced: string[] = []
  /** Possíveis duplicados sem confirmação: não entram. */
  const held = new Set<string>()
  /** Só entram marcados: forçáveis e possíveis. */
  const needsConfirm = new Set<string>()
  const rowById = new Map(
    [...content.paymentRows, ...content.legRows, ...content.rows].map((row) => [row.id, row]),
  )
  const describe = (
    entry: PlannedEntry,
    transactionId: string | null,
    forceable = false,
  ): DuplicateEntry => ({
    externalId: entry.externalId,
    date: isoDay(entry.date),
    amountCents: signedAmount(entry),
    description: entry.description,
    transactionId,
    forceable,
  })
  planned.forEach((entry, index) => {
    const same = content.same.get(index)
    const paid = content.paid.get(index)?.id
    const parts = content.daySum.get(index)
    const near = content.near.get(index)
    let suspects = content.possible.has(index)
      ? [content.possible.get(index)!]
      : near
        ? [near.id]
        : parts
    if (same !== undefined) {
      needsConfirm.add(entry.importHash)
      if (force.has(entry.externalId)) {
        forced.push(entry.externalId)
        suspects = [same]
      } else {
        existing.add(entry.importHash)
      }
    }
    const leg = content.legs.get(index)
    if (paid !== undefined || leg) existing.add(entry.importHash)
    if (existing.has(entry.importHash)) {
      result.duplicateEntries.push({
        ...describe(entry, same ?? paid ?? leg?.id ?? null, same !== undefined),
        ...(paid !== undefined ? { reason: 'CARD_PAYMENT' as const } : {}),
        ...(leg ? { reason: 'TRANSFER_LEG' as const } : {}),
      })
    }
    if (!suspects) return
    needsConfirm.add(entry.importHash)
    const confirmed = confirm.has(entry.externalId)
    if (!confirmed) held.add(entry.importHash)
    else if (same === undefined) forced.push(entry.externalId)
    result.possibleDuplicates.push({
      ...describe(entry, suspects[0]!),
      reason: parts ? 'DAY_SUM' : (near?.reason ?? 'SAME_AMOUNT'),
      existing: suspects.map((id) => {
        const row = rowById.get(id)!
        return {
          transactionId: id,
          date: isoDay(row.date),
          amountCents: row.amount,
          description: row.description,
        }
      }),
      confirmed,
    })
  })
  // Os que dá para forçar primeiro: o corte da lista não pode escondê-los.
  result.duplicateEntries.sort((a, b) => Number(b.forceable) - Number(a.forceable))
  result.duplicateEntries.splice(MAX_LISTED_DUPLICATES)
  result.possibleDuplicates.sort((a, b) => Number(a.confirmed) - Number(b.confirmed))
  // Página da listagem; confirmar vale pelo identificador, listado ou não.
  const offset = input.possibleDuplicatesOffset ?? 0
  result.possibleDuplicatesTotal = result.possibleDuplicates.length
  result.possibleDuplicatesHasMore = result.possibleDuplicatesTotal > offset + MAX_LISTED_DUPLICATES
  result.possibleDuplicates = result.possibleDuplicates.slice(
    offset,
    offset + MAX_LISTED_DUPLICATES,
  )
  result.skippedByPossibleDuplicate = held.size

  // ---- pagamento de fatura: qual fatura --------------------------------------------------
  const limits = async (ids: string[]): Promise<ReadonlyMap<string, Date>> =>
    deps.reconciledUntil && ids.length > 0
      ? deps.reconciledUntil(ctx.userId, ids)
      : new Map<string, Date>()
  const isOpen = (entry: PlannedEntry) =>
    !existing.has(entry.importHash) && !held.has(entry.importHash)
  const paying = planned.flatMap((entry, index) => {
    const item = settleable(entry)
    const found = paymentCards.get(index)
    return item && found && isOpen(entry) ? [{ ...item, cards: found }] : []
  })
  const payments: ReadonlyMap<string, PaymentPlan> = deps.conciliation
    ? await planPayments(deps.conciliation, ctx.userId, paying, limits)
    : new Map(
        paying.map((item) => [
          item.entry.externalId,
          { pay: false as const, reason: 'NO_STATEMENT' as const, candidates: [] },
        ]),
      )
  /** Pagamentos que não serão gravados. */
  const pending = new Set(
    paying
      .filter((item) => !payments.get(item.entry.externalId)!.pay)
      .map((item) => item.entry.importHash),
  )
  const pend = (item: SettleItem, plan: Extract<PaymentPlan, { pay: false }>) => {
    result.pendingCardPayments.push({
      ...lineOf(item),
      reason: plan.reason,
      candidates: plan.candidates,
    })
    if (!plan.blockedBy) return
    result.reconciledPeriodEntries.push(
      periodEntry(item.entry, plan.blockedBy.card, plan.blockedBy.until, false),
    )
    result.skippedByReconciledPeriod += 1
  }

  const rest = planned.filter((entry) => !pending.has(entry.importHash))
  const withheld = await separateReconciled(
    deps,
    ctx.userId,
    rest,
    new Set([...existing, ...held]),
    new Set(rest.flatMap((entry, index) => (needsConfirm.has(entry.importHash) ? [index] : []))),
    accounts,
    result,
  )
  for (const item of paying) {
    const plan = payments.get(item.entry.externalId)!
    if (!plan.pay) pend(item, plan)
  }

  /** Linhas do dono que ficam de fora. */
  const left = new Set<string>()
  const skipped = (entry: PlannedEntry) =>
    !isOpen(entry) ||
    withheld.has(entry.importHash) ||
    pending.has(entry.importHash) ||
    left.has(entry.importHash)
  const paymentOf = (entry: PlannedEntry) => {
    const plan = payments.get(entry.externalId)
    return plan?.pay && !skipped(entry) ? plan : null
  }

  // ---- transferência com o próprio dono (FC2-EX-21) -------------------------------------
  const ownItems: OwnItem[] = []
  const notEligible: PlannedEntry[] = []
  for (const entry of planned) {
    if (!isOwn(entry) || skipped(entry)) continue
    const item = settleable(entry)
    if (item && deps.conciliation) {
      ownItems.push({
        ...item,
        match: matches.get(entry.externalId) ?? null,
        chosen: chosen.get(entry.externalId) ?? null,
        recordedId: content.recorded.get(planned.indexOf(entry)) ?? null,
        convertId: choices.get(entry.externalId)?.convertTransactionId ?? null,
        separate: choices.get(entry.externalId)?.separate ?? false,
      })
    } else notEligible.push(entry)
  }
  const others = planned.flatMap((entry) => {
    const item = settleable(entry)
    return item && !isOwn(entry) && !skipped(entry) && !paymentOf(entry) ? [item] : []
  })
  const conciliation = deps.conciliation && { ...deps.conciliation, scrub: clean }
  const own = conciliation
    ? await planOwnTransfers(conciliation, ctx.userId, {
        items: ownItems,
        others,
        accounts: [...accounts.values()],
        business,
        reconciledUntil: limits,
        isOwnerText: (text) => ownerConfigured && matchOwner(text, identifiers) !== null,
      })
    : { plans: new Map<string, OwnPlan>(), taken: new Set<string>() }
  /** Segundo item do lote: gravado junto com o primeiro. */
  const partners = new Set<string>()
  const unpaired = (entry: PlannedEntry, reason: UnpairedReason, sides: ExistingSide[] = []) => {
    left.add(entry.importHash)
    const account = accountOf(entry)
    result.unpairedTransfers.push({
      externalId: entry.externalId,
      date: isoDay(entry.date),
      amountCents: signedAmount(entry),
      description: entry.description,
      account: account?.name ?? accountsToCreate.get(entry.accountKey)!.name,
      written: false,
      reason,
      candidates: eligibleAccounts(accounts.values(), account?.id ?? '').map((c) => ({
        id: c.id,
        accountName: c.name,
      })),
      existing: sides,
    })
  }
  for (const entry of notEligible) unpaired(entry, 'NOT_ELIGIBLE')
  for (const entry of planned) {
    const plan = own.plans.get(entry.externalId)
    if (!plan) continue
    if (plan.type === 'UNPAIRED') unpaired(entry, plan.reason, plan.existing)
    else if (plan.type === 'PERIOD') {
      left.add(entry.importHash)
      result.reconciledPeriodEntries.push(periodEntry(entry, plan.account.name, plan.until, false))
      result.skippedByReconciledPeriod += 1
    } else if (plan.type === 'POSSIBLE') {
      left.add(entry.importHash)
      result.possibleTransfers.push(
        ...plan.pairs.map((pair) => ({
          ...transferNotice(pair, null, null, 'identificador'),
          reason: pair.reason,
          written: false,
          amountSigned: signedAmount(entry),
          existing: plan.existing,
        })),
      )
    } else if (plan.type === 'PARTNER') partners.add(entry.importHash)
  }

  // ---- transferência entre contas próprias ---------------------------------------------
  const movements = planned.flatMap((entry) => {
    const item = settleable(entry)
    return item &&
      !isOwn(entry) &&
      !skipped(entry) &&
      !paymentOf(entry) &&
      entry.ledgerKind !== 'ADJUSTMENT'
      ? [item]
      : []
  })
  // Linha já usada como outra perna de uma transferência do dono não entra sozinha.
  const paired = new Set(
    [...own.plans.values()].flatMap((plan) =>
      plan.type === 'CREATE' && plan.partner ? [plan.partner.entry.externalId] : [],
    ),
  )
  const transfers: TransferPlans = conciliation
    ? await planTransfers(
        conciliation,
        ctx.userId,
        movements.filter((item) => !paired.has(item.entry.externalId)),
        [...accounts.values()],
        limits,
        own.taken,
      )
    : { convert: new Map(), possible: [], unpaired: [] }
  const origins = new Map<string, ImportedTransfer['origin']>()
  for (const [id, plan] of own.plans) {
    if (plan.type !== 'CONVERT') continue
    transfers.convert.set(id, plan.pair)
    origins.set(id, plan.origin)
  }
  const creating = (entry: PlannedEntry) => {
    const plan = own.plans.get(entry.externalId)
    return plan?.type === 'CREATE' ? plan : null
  }
  /** Itens já resolvidos pela criação de uma transferência. */
  const adopting = (entry: PlannedEntry) => {
    const plan = own.plans.get(entry.externalId)
    return plan?.type === 'ADOPT' ? plan : null
  }
  const settledOwn = (entry: PlannedEntry) =>
    creating(entry) !== null || adopting(entry) !== null || partners.has(entry.importHash)

  // ---- compra e estorno -----------------------------------------------------------------
  const refunds = pairImportedRefunds(
    planned.filter(
      (entry) => !isOwn(entry) && !skipped(entry) && !transfers.convert.has(entry.externalId),
    ),
    content.rows,
    accounts,
  )
  for (const [id, refund] of refunds) {
    if (!refund.reconciled) continue
    refunds.delete(id)
    const entry = planned.find((item) => item.externalId === id)!
    result.possibleRefunds.push({
      ...lineOf({ entry, account: accountOf(entry)! }),
      purchase: refund.purchase,
    })
  }
  const unpairedLines = transfers.unpaired.map((item) => ({
    ...lineOf(item),
    written: true,
    reason: null,
    candidates: eligibleAccounts(accounts.values(), item.account.id).map((c) => ({
      id: c.id,
      accountName: c.name,
    })),
  }))
  const possibleWritten = () =>
    transfers.possible.map((pair) => ({
      pair,
      amountSigned: signedAmount(planned.find((item) => item.externalId === pair.externalId)!),
    }))
  /** Carimba o pagamento ou a perna reconhecidos com a chave da linha: não absorvem outra. */
  const stampAbsorbed = async () => {
    if (!deps.ledger.setTransactionLinks) return
    for (const [index, row] of [...content.paid, ...content.legs]) {
      try {
        await deps.ledger.setTransactionLinks({ userId: ctx.userId }, row.id, {
          importHash: planned[index]!.importHash,
        })
      } catch (error) {
        console.error('[imports] lançamento reconhecido não marcado', (error as Error).name)
      }
    }
  }
  /** Linhas que não entraram por falha, para o total que diverge do banco. */
  const failed = new Set<string>()
  const sumLeftOut = () => {
    const out = new Set([...held, ...withheld, ...pending, ...left, ...failed])
    result.leftOutCents = planned.reduce(
      (sum, entry) =>
        out.has(entry.importHash) && !existing.has(entry.importHash)
          ? sum + entry.ledgerAmount
          : sum,
      0,
    )
  }

  const count = (hashesToCount: ReadonlySet<string>) =>
    planned.filter((entry) => hashesToCount.has(entry.importHash)).length

  if (dryRun) {
    result.duplicates = count(existing)
    result.imported =
      planned.length - result.duplicates - withheld.size - count(held) - pending.size - count(left)
    // Prévia do que entraria sem categoria: o mesmo critério da gravação (ausente ou
    // desconhecida, e nenhuma regra que categorize).
    const uncategorized = planned.filter(
      (entry) =>
        !skipped(entry) &&
        !paymentOf(entry) &&
        !transfers.convert.has(entry.externalId) &&
        !settledOwn(entry) &&
        !refunds.has(entry.externalId) &&
        (entry.categoryRef === null ||
          (!categoryIndex.byKey.has(entry.categoryRef) &&
            !categoryIndex.byName.has(entry.categoryRef) &&
            !willExist.has(entry.categoryRef))),
    )
    const outcomes = await classifyEntries(
      deps,
      ctx.userId,
      uncategorized,
      (entry) => accounts.get(entry.accountKey)?.id ?? '',
      () => null,
      false,
    )
    result.uncategorized = uncategorized.filter(
      (_, index) => !outcomes[index]?.patch.categoryId,
    ).length
    result.createdAccounts = [...accountsToCreate.values()].map((account) => account.name)
    result.createdCategories = categoriesToCreate.map((category) => category.name)
    for (const entry of planned) {
      const payment = paymentOf(entry)
      if (payment) {
        result.recognizedCardPayments.push(paymentNotice(settleable(entry)!, payment, null))
      }
      const pair = skipped(entry) ? undefined : transfers.convert.get(entry.externalId)
      if (pair) {
        result.recognizedTransfers.push(
          transferNotice(pair, null, null, origins.get(entry.externalId)),
        )
      }
      const created = skipped(entry) ? null : creating(entry)
      if (created) {
        result.recognizedTransfers.push(transferNotice(created.pair, null, null, created.origin))
      }
      const adopted = skipped(entry) ? null : adopting(entry)
      if (adopted) {
        result.recognizedTransfers.push(transferNotice(adopted.pair, null, null, 'escolha'))
      }
      const refund = refunds.get(entry.externalId)
      if (refund) {
        result.linkedRefunds.push({
          ...lineOf({ entry, account: accountOf(entry)! }),
          purchase: refund.purchase,
        })
      }
    }
    result.possibleTransfers.push(
      ...possibleWritten().map(({ pair, amountSigned }) => ({
        ...transferNotice(pair, null),
        reason: pair.reason,
        written: true,
        amountSigned,
      })),
    )
    result.unpairedTransfers.push(...unpairedLines)
    sumLeftOut()
    return respond(result)
  }

  // Nada a gravar por falta de decisão do dono: não cria contas, categorias nem lote vazio.
  if (withheld.size + held.size + pending.size + left.size > 0 && planned.every(skipped)) {
    await stampAbsorbed()
    result.unpairedTransfers.push(...unpairedLines)
    result.duplicates = count(existing)
    sumLeftOut()
    const reasons = [
      result.skippedByReconciledPeriod > 0 ? 'cai em período já conferido' : null,
      held.size > 0 ? 'é possível duplicado sem confirmação' : null,
      result.pendingCardPayments.some((item) => item.reason !== 'RECONCILED_PERIOD')
        ? 'é pagamento de fatura pendente'
        : null,
      left.size > 0 ? 'é transferência sem a outra conta definida' : null,
    ].filter(Boolean)
    result.notice = `Nada novo foi gravado: o que falta ${reasons.join(' ou ')}.`
    return respond(result)
  }

  for (const [key, account] of accountsToCreate) {
    accounts.set(key, await deps.accounts.create(ctx.userId, account))
    result.createdAccounts.push(account.name)
  }
  for (const category of categoriesToCreate) {
    const parent = category.parent
      ? resolveCategory(
          categoryIndex.byKey,
          categoryIndex.byName,
          nameKey(category.parent),
          category.type,
        )
      : null
    if (category.parent && !parent) {
      throw new ImportError(
        'IMPORT_INVALID_CATEGORY',
        `Categoria pai não encontrada: ${category.parent}.`,
      )
    }
    const created = await deps.categories.create(ctx.userId, {
      name: category.name,
      type: category.type,
      nature: category.nature ?? null,
      icon: category.icon,
      colorKey: category.colorKey,
      parentId: parent?.id ?? null,
    })
    result.createdCategories.push(created.name)
    categoryIndex = indexCategories([...categoryIndex.byKey.values(), created])
  }

  // ---- lote e lançamentos -------------------------------------------------------------
  let fingerprint = batchFingerprint(source, input.entries)
  let previous = await deps.batches.findByFingerprint(ctx.userId, fingerprint)
  // Forçado depois da primeira gravação: lote próprio, para o desfazer não levar o original.
  const extra = [...forced, ...chosen.keys()]
  if (previous && extra.length > 0) {
    fingerprint = batchFingerprint(source, input.entries, extra)
    previous = await deps.batches.findByFingerprint(ctx.userId, fingerprint)
  }
  const batch =
    previous ??
    (await deps.batches.create(ctx.userId, {
      fingerprint,
      label: input.batch?.label ?? source,
      totalRows: input.entries.length,
      kind: input.batch?.kind,
      accountId: input.batch?.accountId ?? null,
    }))
  result.batchId = batch.id
  if (previous?.status === 'UNDONE') await deps.batches.reopen?.(ctx.userId, batch.id)
  const record: RecordMerge = async (entries, tx) =>
    deps.batches.appendMergeLog?.(ctx.userId, batch.id, entries, tx)

  const categoryOf = (entry: PlannedEntry) =>
    entry.categoryRef
      ? resolveCategory(
          categoryIndex.byKey,
          categoryIndex.byName,
          entry.categoryRef,
          entry.ledgerKind === 'INCOME' ? 'INCOME' : 'EXPENSE',
        )
      : null
  const fresh = planned.filter(
    (entry) =>
      !skipped(entry) &&
      !paymentOf(entry) &&
      !settledOwn(entry) &&
      !transfers.convert.has(entry.externalId),
  )
  const outcomes = await classifyEntries(
    deps,
    ctx.userId,
    fresh,
    (entry) => accounts.get(entry.accountKey)!.id,
    (entry) => categoryOf(entry)?.id ?? null,
    true,
  )
  const byHash = new Map(fresh.map((entry, index) => [entry.importHash, outcomes[index]]))

  const failures: EntryIssue[] = []
  // Aviso (não é falha): um por cartão sem ciclo, fora da contagem de erros do lote.
  const warnings = new Map<string, EntryIssue>()
  const createdIds: string[] = []
  const createdByExternalId = new Map<string, string>()
  const linked: Array<{ refundId: string; purchaseId: string }> = []
  const log: MergeLogEntry[] = []
  const fail = (entry: PlannedEntry, message: string) => {
    failures.push({ index: -1, externalId: entry.externalId, message })
    failed.add(entry.importHash)
    result.failedEntries.push({
      ...lineOf({ entry, account: accounts.get(entry.accountKey)! }),
      message,
    })
  }
  const isRefund = (entry: PlannedEntry) =>
    entry.ledgerKind === 'ADJUSTMENT' && entry.tags.includes(REFUND_TAG)
  // Conferência feita depois da checagem acima: o ledger recusa e o item volta na lista do
  // período, não como erro. `blocked` vale mesmo que um módulo tenha traduzido a recusa.
  const gated = async <T>(fn: () => Promise<T>): Promise<T> =>
    (await runWithPeriodGate({ onError: (error, blocked) => blocked ?? error }, fn)).result
  // Estornos por último: a fatura deles depende das cobranças do próprio lote (FC2-EX-16), e o
  // vínculo com a compra precisa do id dela.
  const ordered = [...planned].sort((a, b) => Number(isRefund(a)) - Number(isRefund(b)))
  for (const entry of ordered) {
    if (existing.has(entry.importHash)) {
      result.duplicates += 1
      continue
    }
    if (skipped(entry) || partners.has(entry.importHash)) continue
    const account = accounts.get(entry.accountKey)!
    const category = categoryOf(entry)
    const rule = byHash.get(entry.importHash)
    const refund = refunds.get(entry.externalId)
    const purchaseId = refund
      ? (refund.purchase.transactionId ??
        createdByExternalId.get(refund.purchaseExternalId!) ??
        null)
      : null
    // O estorno vinculado fica sem categoria própria: acompanha a da compra.
    const ruleCategoryId = category || purchaseId ? null : (rule?.patch.categoryId ?? null)
    const categoryId = category?.id ?? ruleCategoryId
    const reviewed = categoryId !== null || purchaseId !== null || rule?.patch.markReviewed === true
    const data: CreateTransactionInput = {
      accountId: account.id,
      kind: entry.ledgerKind,
      amount: entry.ledgerAmount,
      date: entry.date,
      description: entry.description,
      rawDescription: entry.description,
      categoryId,
      categorySource: category ? 'IMPORT' : ruleCategoryId ? 'RULE' : null,
      merchantId: rule?.merchantId ?? null,
      excludeFromBudget: rule?.patch.excludeFromBudget,
      status: entry.status,
      source: 'IMPORT',
      review: reviewed ? 'REVIEWED' : 'NEEDS_REVIEW',
      tags: [...entry.tags, ...(rule?.patch.tags ?? [])],
      notes: entry.notes,
      importBatchId: batch.id,
      importHash: entry.importHash,
      ...(purchaseId ? { refundOfId: purchaseId } : {}),
    }
    const create = async () => {
      if (!isRefund(entry)) return deps.ledger.createTransaction({ userId: ctx.userId }, data)
      const created = await deps.createRefund(ctx.userId, data)
      if (created.cardNotConfigured) {
        warnings.set(account.id, {
          index: -1,
          externalId: entry.externalId,
          warning: 'CARD_NOT_CONFIGURED',
          message: `O cartão ${account.name} precisa do ciclo configurado (limite, fechamento e vencimento): o estorno ficou sem fatura e não abate o limite usado.`,
        })
      }
      return created
    }
    try {
      const payment = paymentOf(entry)
      if (payment) {
        const item = { entry, account }
        try {
          const paid = await gated(() =>
            createAsCardPayment(
              deps.conciliation!,
              ctx.userId,
              payment.statementId,
              data,
              payment.cardId,
              record,
            ),
          )
          result.imported += 1
          result.recognizedCardPayments.push(paymentNotice(item, payment, paid.transactionId))
          log.push(paid.log)
        } catch (error) {
          if (isLedgerError(error) && error.code === 'LEDGER_DUPLICATE_KEY') throw error
          // Nunca vira despesa: fica pendente.
          const until = isLedgerError(error) ? error.details?.reconciledUntil : undefined
          if (!until) {
            console.error('[imports] pagamento de fatura recusado', (error as Error).name)
          }
          pending.add(entry.importHash)
          pend(item, {
            pay: false,
            reason: until ? 'RECONCILED_PERIOD' : 'REFUSED',
            candidates: [],
            ...(until ? { blockedBy: { card: payment.card, until: String(until) } } : {}),
          })
        }
        continue
      }
      const created = creating(entry)
      if (created) {
        const { other, partner, origin } = created
        const outgoing = signedAmount(entry) < 0
        const mine = { importHash: entry.importHash, importBatchId: batch.id }
        const theirs = {
          importBatchId: batch.id,
          ...(partner ? { importHash: partner.entry.importHash } : {}),
        }
        const done = await gated(() =>
          createOwnTransfer(
            conciliation!,
            ctx.userId,
            {
              sourceAccountId: outgoing ? account.id : other.id,
              destinationAccountId: outgoing ? other.id : account.id,
              amount: Math.abs(entry.ledgerAmount),
              date: new Date(`${created.pair.from.date}T12:00:00.000Z`),
              description: entry.description,
              notes: entry.notes,
              tags: entry.tags.filter((tag) => tag !== REFUND_TAG),
              status: entry.status,
              source: 'IMPORT',
              outgoing: outgoing ? mine : theirs,
              incoming: outgoing ? theirs : mine,
            },
            record,
          ),
        )
        result.imported += partner ? 2 : 1
        result.recognizedTransfers.push(transferNotice(created.pair, done, null, origin))
        log.push(...done.log)
        continue
      }
      const adopted = adopting(entry)
      if (adopted) {
        try {
          const done = await gated(() =>
            adoptAsTransfer(
              conciliation!,
              ctx.userId,
              adopted.existingId,
              { accountId: adopted.other.id, importBatchId: batch.id },
              entry.importHash,
              record,
            ),
          )
          result.imported += 1
          result.recognizedTransfers.push(transferNotice(adopted.pair, done, null, 'escolha'))
          log.push(done.log)
        } catch (error) {
          if (!(error instanceof MatchingError)) throw error
          left.add(entry.importHash)
          result.possibleTransfers.push({
            ...transferNotice(adopted.pair, null, null, 'escolha'),
            reason: 'REFUSED',
            written: false,
            amountSigned: signedAmount(entry),
          })
        }
        continue
      }
      const pair = transfers.convert.get(entry.externalId)
      if (pair) {
        try {
          const done = await gated(() =>
            createAsTransfer(conciliation!, ctx.userId, pair, data, record),
          )
          result.imported += 1
          result.recognizedTransfers.push(
            transferNotice(pair, done, null, origins.get(entry.externalId)),
          )
          log.push(done.log)
          continue
        } catch (error) {
          const refused =
            error instanceof MatchingError ||
            (isLedgerError(error) &&
              (error.code === 'LEDGER_RECONCILED_PERIOD' ||
                error.code === 'LEDGER_RECONCILED_LOCKED' ||
                error.code === 'LEDGER_TXN_NOT_FOUND'))
          if (!refused) throw error
          // Linha do dono nunca entra sozinha como gasto ou renda.
          if (isOwn(entry)) {
            left.add(entry.importHash)
            result.possibleTransfers.push({
              ...transferNotice(pair, null, null, origins.get(entry.externalId)),
              reason: 'REFUSED',
              written: false,
              amountSigned: signedAmount(entry),
            })
            continue
          }
          // O lançamento entra sozinho e o par fica para o dono decidir.
          transfers.possible.push({ ...pair, reason: 'REFUSED' })
        }
      }
      const saved = await gated(create)
      result.imported += 1
      const id = saved?.transaction?.id
      if (id) {
        createdByExternalId.set(entry.externalId, id)
        if (entry.status !== 'PLANNED') createdIds.push(id)
      }
      if (refund) {
        if (id && purchaseId) linked.push({ refundId: id, purchaseId })
        result.linkedRefunds.push({
          ...lineOf({ entry, account }),
          purchase: { ...refund.purchase, transactionId: purchaseId },
        })
      }
      if (categoryId === null && purchaseId === null) result.uncategorized += 1
    } catch (error) {
      // A transferência com a outra ponta no lote falha inteira: as duas linhas são listadas.
      const partner = creating(entry)?.partner
      const lines = partner ? [entry, partner.entry] : [entry]
      for (const line of lines) {
        if (isLedgerError(error) && error.code === 'LEDGER_DUPLICATE_KEY') {
          result.duplicates += 1
        } else if (isLedgerError(error) && error.code === 'LEDGER_RECONCILED_PERIOD') {
          const until = String(error.details?.reconciledUntil)
          const needsForce = forced.includes(line.externalId)
          const name = accounts.get(line.accountKey)!.name
          failed.add(line.importHash)
          result.reconciledPeriodEntries.push(periodEntry(line, name, until, needsForce))
          result.skippedByReconciledPeriod += 1
        } else {
          fail(line, isLedgerError(error) ? error.message : 'Falha ao gravar o lançamento.')
        }
      }
    }
  }
  result.possibleTransfers.push(
    ...possibleWritten().map(({ pair, amountSigned }) => ({
      ...transferNotice(pair, null, createdByExternalId.get(pair.externalId) ?? null),
      reason: pair.reason,
      written: true,
      amountSigned,
    })),
  )
  result.unpairedTransfers.push(...unpairedLines)
  await stampAbsorbed()
  sumLeftOut()

  const merged = await matchCreated(deps, ctx.userId, createdIds, result, record)
  // O previsto que absorveu a compra herda o estorno dela.
  for (const { refundId, purchaseId } of linked) {
    const survivor = merged.find(
      (item) => item.type === 'PLANNED_ABSORBED' && item.removedId === purchaseId,
    )
    if (!survivor || !deps.ledger.setTransactionLinks) continue
    try {
      await deps.ledger.setTransactionLinks({ userId: ctx.userId }, refundId, {
        refundOfId: survivor.transactionId,
      })
    } catch (error) {
      console.error('[imports] vínculo do estorno falhou', (error as Error).name)
    }
  }

  const interrupted = previous?.status === 'PENDING'
  const recovered = interrupted ? planned.filter((e) => hashed.has(e.importHash)).length : 0
  result.issues = [...issues, ...failures]
  await deps.batches.finish(ctx.userId, batch.id, 'PROCESSED', {
    totalRows: input.entries.length,
    // Lote desfeito e reimportado recomeça a contagem.
    newCount:
      (previous && previous.status !== 'UNDONE' ? previous.newCount : 0) +
      recovered +
      result.imported,
    duplicateCount: result.duplicates,
    errorCount: result.issues.length,
    periodStart: period?.from ?? null,
    periodEnd: period?.to ?? null,
    errorLog:
      result.issues.length > 0
        ? result.issues
            .slice(0, 50)
            .map((issue) => ({ index: issue.index, message: clean(issue.message) }))
        : null,
    ...(merged.length > 0 ? { mergedManualCount: merged.length } : {}),
    ...(merged.length + log.length > 0
      ? {
          mergeLog: [
            ...(previous && previous.status !== 'UNDONE' ? (previous.mergeLog ?? []) : []),
            ...merged,
            ...log,
          ],
        }
      : {}),
    ...(result.pendingMatches.length > 0 ? { ambiguousCount: result.pendingMatches.length } : {}),
  })
  result.issues = [...result.issues, ...warnings.values()]
  // Lote que não gravou nada não é o "original" de um reenvio.
  const earlier =
    previous && previous.status !== 'UNDONE' && previous.newCount > 0 ? previous : null
  if (result.imported === 0 && recovered > 0) {
    result.notice = `Uma tentativa anterior foi interrompida: o lote ${batch.id} foi fechado com o que ela gravou e pode ser desfeito.`
  } else if (result.imported === 0) {
    // Devolver o id aqui convidaria a desfazer a importação original.
    result.batchId = null
    result.previousBatchId = earlier?.id ?? null
    result.notice = earlier
      ? `Nada novo foi gravado; este conteúdo já tinha sido importado no lote ${earlier.id}.`
      : 'Nada novo foi gravado; não há lote desta chamada para desfazer.'
  } else if (earlier) {
    result.notice = `O lote ${batch.id} já tinha lançamentos de um envio anterior: desfazê-lo apaga também aqueles.`
  }
  return respond(result)
}
