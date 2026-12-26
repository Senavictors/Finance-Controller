import {
  countsInPeriodLock,
  isLedgerError,
  periodAllowed,
  runWithPeriodGate,
} from '@/server/modules/ledger'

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
import type {
  ImportAccountRef,
  ImportCategoryRef,
  ImportContext,
  ImportBatchOrigin,
  ImportDeps,
  MergeLogEntry,
  NewImportAccount,
  NewImportCategory,
} from './ports'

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
  /** Serão gravados, mas há outro com a mesma conta, data e valor; no máximo 100. */
  possibleDuplicates: DuplicateEntry[]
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
 * lançamento da conta; o lote normalizado só com o que veio de arquivo, porque entre lotes
 * normalizados `externalId` diferente é lançamento diferente. Previstos ficam para o matching.
 */
async function findContentDuplicates(
  deps: ImportDeps,
  userId: string,
  planned: readonly PlannedEntry[],
  hashed: ReadonlySet<string>,
  accountId: (entry: PlannedEntry) => string | undefined,
  fromFileBatch: boolean,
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
        descriptions: [item.description],
        notes: item.notes,
      },
    })
  })
  const period = periodOf(incoming.map(({ index }) => planned[index]!))
  if (!period) return { same: new Map<number, string>(), possible: new Map<number, string>() }

  const rows = await deps.batches.listEntries(userId, {
    accountIds: [...new Set(incoming.map(({ entry }) => entry.accountId))],
    ...period,
  })
  const candidates = rows
    .filter(
      (row) =>
        row.status !== 'PLANNED' &&
        (fromFileBatch || row.fromFile) &&
        // Já consumido pela chave de importação deste lote.
        !(row.importHash && hashed.has(row.importHash)) &&
        // Ocorrência de série ainda à espera da cobrança: quem casa é o matching (ADR-020).
        !(row.seriesId !== null && row.source === 'RECURRING' && row.importHash === null),
    )
    .map((row) => ({ ...row, descriptions: [row.description, row.rawDescription] }))
  return matchByContent(incoming, candidates)
}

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
  sameContent: ReadonlyMap<number, string>,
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
): Promise<MergeLogEntry[]> {
  const merged: MergeLogEntry[] = []
  if (!deps.matchPlanned) return merged
  for (const id of ids) {
    try {
      const outcome = await deps.matchPlanned(userId, id)
      if (outcome.applied) {
        result.matchedPlanned += 1
        merged.push({
          type: 'PLANNED_ABSORBED',
          transactionId: outcome.transactionId,
          removedId: outcome.originalTransactionId,
        })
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
  if (result.unknownAccounts.length > 0) return result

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
  const content = await findContentDuplicates(
    deps,
    ctx.userId,
    planned,
    hashed,
    (entry) => accounts.get(entry.accountKey)?.id,
    input.batch !== undefined,
  )
  const existing = new Set(hashed)
  const force = new Set((input.forceDuplicates ?? []).map((id) => id.trim()))
  const forced: string[] = []
  const describe = (
    entry: PlannedEntry,
    transactionId: string | null,
    forceable = false,
  ): DuplicateEntry => ({
    externalId: entry.externalId,
    date: entry.date.toISOString().slice(0, 10),
    amountCents: signedAmount(entry),
    description: entry.description,
    transactionId,
    forceable,
  })
  planned.forEach((entry, index) => {
    const same = content.same.get(index)
    let possible = content.possible.get(index)
    if (same !== undefined) {
      if (force.has(entry.externalId)) {
        forced.push(entry.externalId)
        possible = same
      } else {
        existing.add(entry.importHash)
      }
    }
    if (existing.has(entry.importHash)) {
      result.duplicateEntries.push(describe(entry, same ?? null, same !== undefined))
    }
    if (possible !== undefined) result.possibleDuplicates.push(describe(entry, possible))
  })
  // Os que dá para forçar primeiro: o corte da lista não pode escondê-los.
  result.duplicateEntries.sort((a, b) => Number(b.forceable) - Number(a.forceable))
  result.duplicateEntries.splice(MAX_LISTED_DUPLICATES)
  result.possibleDuplicates.splice(MAX_LISTED_DUPLICATES)

  const withheld = await separateReconciled(
    deps,
    ctx.userId,
    planned,
    existing,
    content.same,
    accounts,
    result,
  )

  if (dryRun) {
    result.duplicates = planned.filter((entry) => existing.has(entry.importHash)).length
    result.imported = planned.length - result.duplicates - withheld.size
    // Prévia do que entraria sem categoria: o mesmo critério da gravação (ausente ou
    // desconhecida, e nenhuma regra que categorize).
    const pending = planned.filter(
      (entry) =>
        !existing.has(entry.importHash) &&
        !withheld.has(entry.importHash) &&
        (entry.categoryRef === null ||
          (!categoryIndex.byKey.has(entry.categoryRef) &&
            !categoryIndex.byName.has(entry.categoryRef) &&
            !willExist.has(entry.categoryRef))),
    )
    const outcomes = await classifyEntries(
      deps,
      ctx.userId,
      pending,
      (entry) => accounts.get(entry.accountKey)?.id ?? '',
      () => null,
      false,
    )
    result.uncategorized = pending.filter((_, index) => !outcomes[index]?.patch.categoryId).length
    result.createdAccounts = [...accountsToCreate.values()].map((account) => account.name)
    result.createdCategories = categoriesToCreate.map((category) => category.name)
    return capPeriodEntries(result)
  }

  // Só sobrou período conferido: não cria contas, categorias nem lote vazio.
  if (
    withheld.size > 0 &&
    planned.every((entry) => existing.has(entry.importHash) || withheld.has(entry.importHash))
  ) {
    result.duplicates = planned.filter((entry) => existing.has(entry.importHash)).length
    result.notice = 'Nada novo foi gravado: o que falta cai em período já conferido.'
    return capPeriodEntries(result)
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
  if (previous && forced.length > 0) {
    fingerprint = batchFingerprint(source, input.entries, forced)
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
    (entry) => !existing.has(entry.importHash) && !withheld.has(entry.importHash),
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
  const isRefund = (entry: PlannedEntry) =>
    entry.ledgerKind === 'ADJUSTMENT' && entry.tags.includes(REFUND_TAG)
  // Estornos por último: a fatura deles depende das cobranças do próprio lote (FC2-EX-16).
  const ordered = [...planned].sort((a, b) => Number(isRefund(a)) - Number(isRefund(b)))
  for (const entry of ordered) {
    if (existing.has(entry.importHash)) {
      result.duplicates += 1
      continue
    }
    if (withheld.has(entry.importHash)) continue
    const account = accounts.get(entry.accountKey)!
    const category = categoryOf(entry)
    const rule = byHash.get(entry.importHash)
    const ruleCategoryId = category ? null : (rule?.patch.categoryId ?? null)
    const categoryId = category?.id ?? ruleCategoryId
    const reviewed = categoryId !== null || rule?.patch.markReviewed === true
    try {
      const create = async (data: Parameters<ImportDeps['ledger']['createTransaction']>[1]) => {
        if (!isRefund(entry)) return deps.ledger.createTransaction({ userId: ctx.userId }, data)
        const refund = await deps.createRefund(ctx.userId, data)
        if (refund.cardNotConfigured) {
          warnings.set(account.id, {
            index: -1,
            externalId: entry.externalId,
            warning: 'CARD_NOT_CONFIGURED',
            message: `O cartão ${account.name} precisa do ciclo configurado (limite, fechamento e vencimento): o estorno ficou sem fatura e não abate o limite usado.`,
          })
        }
        return refund
      }
      // Conferência feita depois da checagem acima: o ledger recusa e o item volta na lista
      // do período, não como erro. `blocked` vale mesmo que um módulo tenha traduzido a recusa.
      const { result: saved } = await runWithPeriodGate(
        { onError: (error, blocked) => blocked ?? error },
        () =>
          create({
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
          }),
      )
      result.imported += 1
      if (entry.status !== 'PLANNED' && saved?.transaction) createdIds.push(saved.transaction.id)
      if (categoryId === null) result.uncategorized += 1
    } catch (error) {
      if (isLedgerError(error) && error.code === 'LEDGER_DUPLICATE_KEY') {
        result.duplicates += 1
        continue
      }
      if (isLedgerError(error) && error.code === 'LEDGER_RECONCILED_PERIOD') {
        const until = String(error.details?.reconciledUntil)
        const needsForce = forced.includes(entry.externalId)
        result.reconciledPeriodEntries.push(periodEntry(entry, account.name, until, needsForce))
        result.skippedByReconciledPeriod += 1
        continue
      }
      failures.push({
        index: -1,
        externalId: entry.externalId,
        message: isLedgerError(error) ? error.message : 'Falha ao gravar o lançamento.',
      })
    }
  }

  const merged = await matchCreated(deps, ctx.userId, createdIds, result)

  result.issues = [...issues, ...failures]
  await deps.batches.finish(ctx.userId, batch.id, 'PROCESSED', {
    totalRows: input.entries.length,
    // Lote desfeito e reimportado recomeça a contagem.
    newCount: (previous && previous.status !== 'UNDONE' ? previous.newCount : 0) + result.imported,
    duplicateCount: result.duplicates,
    errorCount: result.issues.length,
    periodStart: period?.from ?? null,
    periodEnd: period?.to ?? null,
    errorLog:
      result.issues.length > 0
        ? result.issues
            .slice(0, 50)
            .map((issue) => ({ index: issue.index, message: issue.message }))
        : null,
    ...(merged.length > 0 ? { mergedManualCount: merged.length, mergeLog: merged } : {}),
    ...(result.pendingMatches.length > 0 ? { ambiguousCount: result.pendingMatches.length } : {}),
  })
  result.issues = [...result.issues, ...warnings.values()]
  const earlier = previous && previous.status !== 'UNDONE' ? previous : null
  if (result.imported === 0) {
    // Devolver o id aqui convidaria a desfazer a importação original.
    result.batchId = null
    result.previousBatchId = earlier?.id ?? null
    result.notice = earlier
      ? `Nada novo foi gravado; este conteúdo já tinha sido importado no lote ${earlier.id}.`
      : 'Nada novo foi gravado; não há lote desta chamada para desfazer.'
  } else if (earlier && earlier.newCount > 0) {
    result.notice = `O lote ${batch.id} já tinha lançamentos de um envio anterior: desfazê-lo apaga também aqueles.`
  }
  return capPeriodEntries(result)
}
