/**
 * Estado e derivação da sheet de captura (FC2-F2-04). Puro: nada de rede, DOM ou relógio
 * (hora e ids são injetados). O parser e as sugestões rodam aqui, de forma síncrona.
 */
import { maxValueMessage } from '@/lib/money'
import { formatAmountText } from '@/components/fc/lib/amount'
import { buildAccountRefs, parseQuickAdd } from '@/server/modules/capture/domain'
import type { AccountSource, Draft, DraftKind, DraftWarning } from '@/server/modules/capture/domain'
import type { CaptureContext } from '@/server/modules/capture/application/get-capture-context'
import { enrichDraft } from '@/server/modules/merchants/domain/enrich-draft'
import { normalizeMerchantKey } from '@/server/modules/merchants/domain/normalize-merchant'
import type { MerchantMemory } from '@/server/modules/merchants/domain/types'

export type { CaptureContext }
export type ContextAccount = CaptureContext['accounts'][number]
export type ContextCategory = CaptureContext['categories'][number]

export type TypeChoice = DraftKind | 'REFUND'

/** Campos travados pelo dono num seletor: o parser deixa de sobrescrevê-los. */
export type Locks = {
  type?: TypeChoice
  amountCents?: number
  /** `null` é "Sem categoria" escolhido de propósito. */
  categoryId?: string | null
  accountId?: string
  toAccountId?: string
  date?: string
}
export type LockKey = keyof Locks

export type SaveRequest = { id: string; signature: string }

export type CaptureState = {
  text: string
  locks: Locks
  /** `clientRequestId` da última tentativa e o rascunho a que ele pertence. */
  request: SaveRequest | null
  failure: { message: string; signature: string } | null
  lastSaved: { accountId: string; date: string } | null
}

export const initialState: CaptureState = {
  text: '',
  locks: {},
  request: null,
  failure: null,
  lastSaved: null,
}

export type StoredDraft = { text: string; savedAt: number }

export type CaptureAction =
  | { type: 'text'; text: string }
  | { type: 'lock'; patch: Locks }
  | { type: 'unlock'; key: LockKey }
  | { type: 'request'; request: SaveRequest }
  | { type: 'failed'; message: string; signature: string }
  /** `keep`: "Salvar e outro" mantém conta e data travadas. */
  | { type: 'saved'; keep: boolean; accountId: string; date: string }
  /** Ao abrir: rascunho guardado ainda válido, ou `null`. */
  | { type: 'restore'; stored: StoredDraft | null }

export function captureReducer(state: CaptureState, action: CaptureAction): CaptureState {
  switch (action.type) {
    case 'text':
      return { ...state, text: action.text }
    case 'lock':
      return { ...state, locks: { ...state.locks, ...action.patch } }
    case 'unlock': {
      const locks = { ...state.locks }
      delete locks[action.key]
      return { ...state, locks }
    }
    case 'request':
      return { ...state, request: action.request, failure: null }
    case 'failed':
      return { ...state, failure: { message: action.message, signature: action.signature } }
    case 'saved': {
      const lastSaved = { accountId: action.accountId, date: action.date }
      return { ...initialState, lastSaved, locks: action.keep ? { ...lastSaved } : {} }
    }
    case 'restore': {
      const { stored } = action
      if (!stored) return { ...initialState, lastSaved: state.lastSaved }
      // Mesmo texto: os campos travados e o id da tentativa continuam valendo.
      if (stored.text === state.text) return state
      return { ...initialState, lastSaved: state.lastSaved, text: stored.text }
    }
  }
}

/* ---------- Rascunho em sessionStorage ---------- */

export const DRAFT_KEY = 'fc:capture-draft'
export const DRAFT_TTL_MS = 5 * 60_000

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function readDraft(storage: () => DraftStorage, now: number): StoredDraft | null {
  try {
    const raw = storage().getItem(DRAFT_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<StoredDraft> | null
    if (typeof value?.text !== 'string' || typeof value.savedAt !== 'number') return null
    if (value.text === '' || now - value.savedAt >= DRAFT_TTL_MS) return null
    return { text: value.text, savedAt: value.savedAt }
  } catch {
    return null
  }
}

/** Texto vazio apaga o rascunho. */
export function writeDraft(storage: () => DraftStorage, text: string, now: number): void {
  try {
    if (text.trim() === '') storage().removeItem(DRAFT_KEY)
    else storage().setItem(DRAFT_KEY, JSON.stringify({ text, savedAt: now }))
  } catch {
    // Navegação privada ou cota: o rascunho só deixa de sobreviver.
  }
}

/* ---------- Idempotência ---------- */

/** O mesmo rascunho reutiliza o id (retry idempotente); rascunho alterado ganha outro. */
export function resolveRequest(
  previous: SaveRequest | null,
  signature: string,
  createId: () => string,
): SaveRequest {
  return previous?.signature === signature ? previous : { id: createId(), signature }
}

/* ---------- Derivação ---------- */

export type CaptureBody = {
  kind: DraftKind
  isRefund: boolean
  amountCents: number
  installments: { count: number } | null
  description: string
  accountId: string
  toAccountId: string | null
  categoryId: string | null
  date: string
  tags: string[]
  source: 'QUICKADD'
  rawText: string
  userLockedFields: ('categoryId' | 'accountId' | 'amount' | 'date')[]
}

export type PreviewBody = Pick<
  CaptureBody,
  'kind' | 'isRefund' | 'amountCents' | 'installments' | 'accountId' | 'date'
>

export type PickerKind = 'type' | 'amount' | 'category' | 'account' | 'toAccount' | 'date'

export type ChipModel = {
  key: string
  /** Rótulo do campo, para leitores de tela. */
  field: string
  label: string
  picker: PickerKind | null
  lockKey: LockKey | null
  missing: boolean
  locked: boolean
  icon?: { icon: string | null; colorKey: string | null }
}

export type MissingField = 'amount' | 'description' | 'account' | 'toAccount'

export type CaptureView = {
  typeChoice: TypeChoice
  kind: DraftKind
  isRefund: boolean
  amountCents: number | null
  description: string
  accountId: string | null
  toAccountId: string | null
  categoryId: string | null
  categoryType: 'INCOME' | 'EXPENSE'
  date: string
  installments: number
  isCard: boolean
  cardNotConfigured: boolean
  chips: ChipModel[]
  /** Motivos das sugestões aplicadas. */
  reasons: string[]
  /** Categorias alternativas sugeridas, para o topo do seletor. */
  alternativeIds: string[]
  missing: MissingField[]
  warnings: string[]
  canSave: boolean
  /** O valor do texto passa do teto: a linha de texto é o campo com erro. */
  amountTooBig: boolean
  body: CaptureBody | null
  signature: string | null
  preview: PreviewBody | null
}

/** Teto de `amountCents` aceito pela API (mesmo limite do ledger). */
export const MAX_AMOUNT_CENTS = 2_000_000_000

export const TYPE_LABELS: Record<TypeChoice, string> = {
  EXPENSE: 'Despesa',
  INCOME: 'Entrada',
  TRANSFER: 'Transferência',
  REFUND: 'Estorno',
}

export function parseText(text: string, context: CaptureContext): Draft {
  // Sem `defaultAccountId`: com ele a sugestão por estabelecimento nunca apareceria.
  return parseQuickAdd(text, {
    today: context.today,
    accounts: buildAccountRefs(context.accounts as AccountSource[]),
    maxInstallments: context.maxInstallments,
  })
}

export function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** `dd/mm` de uma data de calendário (`YYYY-MM-DD`), sem passar pelo fuso do aparelho. */
export function shortDate(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`
}

export function dateLabel(day: string, today: string): string {
  if (day === today) return 'Hoje'
  if (day === shiftDay(today, -1)) return 'Ontem'
  return day.slice(0, 4) === today.slice(0, 4)
    ? shortDate(day)
    : `${shortDate(day)}/${day.slice(0, 4)}`
}

function warningText(
  warning: DraftWarning,
  view: { amountCents: number | null; locks: Locks; maxInstallments: number },
): string | null {
  const { locks, amountCents } = view
  const typedAmount = locks.amountCents !== undefined
  switch (warning.code) {
    case 'MULTIPLE_AMOUNTS':
      return typedAmount || amountCents === null
        ? null
        : `Achei mais de um valor; usei ${formatAmountText(amountCents)}`
    case 'AMBIGUOUS_ACCOUNT':
      return locks.accountId || locks.toAccountId
        ? null
        : 'Mais de uma conta atende por esse nome: escolha a conta'
    case 'AMBIGUOUS_AMOUNT':
      return typedAmount ? null : 'Não entendi o valor: escreva em reais, como 45,90'
    case 'ZERO_AMOUNT':
      return typedAmount ? null : 'O valor precisa ser maior que zero'
    case 'FOREIGN_CURRENCY_UNSUPPORTED':
      return typedAmount ? null : 'Moeda estrangeira não é convertida: informe o valor em reais'
    case 'INVALID_DATE':
      return locks.date ? null : 'Essa data não existe: usei hoje'
    case 'SAME_ACCOUNT':
      return 'Origem e destino são a mesma conta'
    case 'INSTALLMENTS_OUT_OF_RANGE':
      return `Parcelas vão de 2 a ${view.maxInstallments}: vai como à vista`
    case 'TEXT_TRUNCATED':
      return 'Texto longo demais: só o começo foi lido'
    default:
      // DATE_IN_FUTURE sai da data final (que pode ter vindo do seletor).
      return null
  }
}

export function deriveView(
  state: CaptureState,
  context: CaptureContext,
  merchants: readonly MerchantMemory[],
): CaptureView {
  const { locks, text } = state
  const parsed = parseText(text, context)

  const typeChoice: TypeChoice = locks.type ?? (parsed.isRefund ? 'REFUND' : parsed.kind)
  const kind: DraftKind = typeChoice === 'REFUND' ? 'INCOME' : typeChoice
  const isRefund = typeChoice === 'REFUND'
  const isTransfer = kind === 'TRANSFER'

  const accountById = new Map(context.accounts.map((account) => [account.id, account]))
  const known = (id: string | null | undefined): string | null =>
    id && accountById.has(id) ? id : null

  const key = normalizeMerchantKey(parsed.description)
  const memory = (key && merchants.find((item) => item.key === key)) || null
  const toFromText = isTransfer ? (parsed.toAccount?.id ?? null) : null
  const enriched = enrichDraft(
    { ...parsed, kind, isRefund, toAccount: toFromText ? { id: toFromText } : null },
    {
      memory,
      recentAccountId: context.defaultAccountId,
      categories: context.categories,
      today: context.today,
    },
  )

  let toAccountId = isTransfer ? (known(locks.toAccountId) ?? known(toFromText)) : null

  // Conta: travada > texto > sugestão > última usada. Nunca ordem alfabética.
  const lockedAccount = known(locks.accountId)
  const textAccount = known(parsed.account?.id)
  // Apelido ambíguo: o texto citou uma conta, então não se adivinha outra por cima.
  const namedButUnresolved =
    !parsed.account && parsed.spans.some((span) => span.field === 'account')
  let accountId = lockedAccount ?? textAccount
  let accountReason: string | null = null
  if (!accountId && !namedButUnresolved) {
    // Cartão só recebe despesa: não é sugerido para entrada, estorno ou transferência.
    const fits = (id: string | null): string | null =>
      id && (kind === 'EXPENSE' && !isRefund ? true : accountById.get(id)!.type !== 'CREDIT_CARD')
        ? id
        : null
    const suggested = fits(known(enriched.accountSuggestion?.id))
    const fallback = fits(known(context.defaultAccountId))
    if (suggested) {
      accountId = suggested
      accountReason = enriched.accountSuggestion!.reason
    } else if (fallback && fallback !== toAccountId) {
      accountId = fallback
      accountReason = 'Última conta usada'
    }
  }
  const sameAccount = toAccountId !== null && toAccountId === accountId
  if (sameAccount) toAccountId = null

  const categoryType = kind === 'INCOME' && !isRefund ? 'INCOME' : 'EXPENSE'
  const categories = new Map(
    context.categories
      .filter((category) => category.type === categoryType)
      .map((category) => [category.id, category]),
  )
  // Categoria travada de outro tipo (o tipo mudou depois) deixa de valer.
  const categoryLocked =
    !isTransfer &&
    locks.categoryId !== undefined &&
    (locks.categoryId === null || categories.has(locks.categoryId))
  const categoryId = isTransfer
    ? null
    : categoryLocked
      ? locks.categoryId!
      : enriched.categoryId && categories.has(enriched.categoryId)
        ? enriched.categoryId
        : null

  const amountCents = locks.amountCents ?? parsed.amountCents
  const date = locks.date ?? parsed.date
  // `transf 500 pj para itau` não tem descrição no texto, e a API exige uma.
  const description = parsed.description.trim() || (isTransfer ? 'Transferência' : '')
  const account = accountId ? accountById.get(accountId)! : null
  const isCard = account?.type === 'CREDIT_CARD'
  const installments = kind === 'EXPENSE' ? (parsed.installments?.count ?? 1) : 1
  const cardNotConfigured = isCard && kind === 'EXPENSE' && !account.cardConfigured
  const installmentsWithoutCard = installments > 1 && account !== null && !isCard

  const missing: MissingField[] = []
  if (amountCents === null) missing.push('amount')
  if (description === '') missing.push('description')
  if (!accountId) missing.push('account')
  if (isTransfer && !toAccountId) missing.push('toAccount')

  const warnings = parsed.warnings
    .filter((warning) => warning.code !== 'SAME_ACCOUNT')
    .map((warning) =>
      warningText(warning, { amountCents, locks, maxInstallments: context.maxInstallments }),
    )
    .filter((message): message is string => message !== null)
  if (sameAccount || (isTransfer && parsed.warnings.some((w) => w.code === 'SAME_ACCOUNT'))) {
    if (!toAccountId) warnings.push('Origem e destino são a mesma conta')
  }
  // A trava vence o texto; o aviso evita que o dono ache que o texto valeu.
  if (lockedAccount && textAccount && textAccount !== lockedAccount) {
    const named = accountById.get(textAccount)!.name
    warnings.push(`O texto cita ${named}, mas a conta está travada em ${account!.name}`)
  }
  if (locks.date !== undefined && parsed.dateSource === 'TEXT' && parsed.date !== locks.date) {
    const locked = dateLabel(locks.date, context.today)
    warnings.push(`O texto cita ${shortDate(parsed.date)}, mas a data está travada: ${locked}`)
  }
  // O valor é o campo de maior risco: a trava vence o texto, e o dono precisa saber.
  if (
    locks.amountCents !== undefined &&
    parsed.amountCents !== null &&
    parsed.amountCents !== locks.amountCents
  ) {
    warnings.push(
      `O texto cita ${formatAmountText(parsed.amountCents)}, mas o valor está travado em ${formatAmountText(locks.amountCents)}`,
    )
  }
  const amountTooBig = amountCents !== null && amountCents > MAX_AMOUNT_CENTS
  if (amountTooBig) {
    warnings.push(`${maxValueMessage(MAX_AMOUNT_CENTS)}. Confira o número.`)
  }
  if (date > context.today) warnings.push('Data futura: entra como previsto')
  if (installmentsWithoutCard) {
    warnings.push('Parcelamento só em cartão: escolha um cartão ou tire as parcelas do texto')
  }
  if (text.trim() !== '' && description === '') {
    warnings.push('Falta a descrição: escreva o que foi')
  }

  const canSave =
    missing.length === 0 && !cardNotConfigured && !installmentsWithoutCard && !amountTooBig

  const userLockedFields: CaptureBody['userLockedFields'] = []
  if (categoryLocked) userLockedFields.push('categoryId')
  if (lockedAccount) userLockedFields.push('accountId')
  if (locks.amountCents !== undefined) userLockedFields.push('amount')
  if (locks.date !== undefined) userLockedFields.push('date')

  const parcels = isCard && installments > 1 ? { count: installments } : null
  const body: CaptureBody | null = canSave
    ? {
        kind,
        isRefund,
        amountCents: amountCents!,
        installments: parcels,
        description: description.slice(0, 120),
        accountId: accountId!,
        toAccountId,
        categoryId,
        date,
        tags: parsed.tags.slice(0, 10).map((tag) => tag.slice(0, 32)),
        source: 'QUICKADD',
        rawText: text.slice(0, 500),
        userLockedFields,
      }
    : null

  const preview: PreviewBody | null =
    kind === 'EXPENSE' && isCard && !cardNotConfigured && amountCents !== null
      ? { kind, isRefund, amountCents, installments: parcels, accountId: accountId!, date }
      : null

  const chips: ChipModel[] = []
  const chip = (model: Partial<ChipModel> & Pick<ChipModel, 'key' | 'field' | 'label'>) =>
    chips.push({ picker: null, lockKey: null, missing: false, locked: false, ...model })

  chip({
    key: 'type',
    field: 'Tipo',
    label: TYPE_LABELS[typeChoice],
    picker: 'type',
    lockKey: 'type',
    locked: locks.type !== undefined,
  })
  chip({
    key: 'amount',
    field: 'Valor',
    label: amountCents === null ? 'Valor?' : formatAmountText(amountCents),
    picker: 'amount',
    lockKey: 'amountCents',
    missing: amountCents === null,
    locked: locks.amountCents !== undefined,
  })
  if (!isTransfer) {
    const category = categoryId ? categories.get(categoryId) : undefined
    chip({
      key: 'category',
      field: 'Categoria',
      label: category?.name ?? 'Sem categoria',
      picker: 'category',
      lockKey: 'categoryId',
      locked: categoryLocked,
      icon: category ? { icon: category.icon, colorKey: category.colorKey } : undefined,
    })
  }
  chip({
    key: 'account',
    field: 'Conta',
    label: account?.name ?? 'Conta?',
    picker: 'account',
    lockKey: 'accountId',
    missing: !account,
    locked: lockedAccount !== null,
  })
  if (isTransfer) {
    chip({
      key: 'toAccount',
      field: 'Para',
      label: toAccountId ? `Para ${accountById.get(toAccountId)!.name}` : 'Para?',
      picker: 'toAccount',
      lockKey: 'toAccountId',
      missing: !toAccountId,
      locked: known(locks.toAccountId) !== null && toAccountId !== null,
    })
  }
  chip({
    key: 'date',
    field: 'Data',
    label: dateLabel(date, context.today),
    picker: 'date',
    lockKey: 'date',
    locked: locks.date !== undefined,
  })
  if (isCard && kind === 'EXPENSE') {
    chip({
      key: 'installments',
      field: 'Parcelas',
      label: installments > 1 ? `${installments}x` : 'À vista',
    })
  }
  for (const tag of parsed.tags) chip({ key: `tag:${tag}`, field: 'Tag', label: `#${tag}` })

  const reasons: string[] = []
  if (!categoryLocked && categoryId && enriched.categoryReason) {
    reasons.push(enriched.categoryReason)
  }
  if (accountReason) reasons.push(accountReason)

  // `rawText` fica fora: um espaço a mais não faz outro lançamento.
  const signature = body ? JSON.stringify({ ...body, rawText: undefined }) : null

  return {
    typeChoice,
    kind,
    isRefund,
    amountCents,
    description,
    accountId,
    toAccountId,
    categoryId,
    categoryType,
    date,
    installments,
    isCard,
    cardNotConfigured,
    chips,
    reasons,
    alternativeIds: enriched.alternatives.map((item) => item.categoryId),
    missing,
    warnings,
    canSave,
    amountTooBig,
    body,
    signature,
    preview,
  }
}

/* ---------- Presets de parcelas ---------- */

export const INSTALLMENT_PRESETS = [1, 2, 3, 6, 10, 12] as const

/**
 * Reescreve o texto com o parcelamento escolhido, trocando o que já houvesse. Em `10x de 240`
 * o valor está dentro do trecho das parcelas: o total volta por extenso.
 */
export function setInstallments(text: string, count: number, context: CaptureContext): string {
  const parsed = parseText(text, context)
  const hasStatedAmount = parsed.spans.some(
    (span) => span.field === 'amount' && /\d/.test(span.text),
  )
  const total =
    parsed.installments?.mode === 'PER_INSTALLMENT' &&
    !hasStatedAmount &&
    parsed.amountCents !== null
      ? (parsed.amountCents / 100).toFixed(2).replace('.', ',')
      : ''

  let next = text
  for (const span of parsed.spans.filter((item) => item.field === 'installments').reverse()) {
    next = `${next.slice(0, span.start)}${total}${next.slice(span.end)}`
  }
  next = next.replace(/\s+/g, ' ').trim()
  return count > 1 ? `${next} ${count}x`.trim() : next
}

export function savedMessage(body: Pick<CaptureBody, 'description' | 'amountCents'>): string {
  return `Salvo · ${body.description} ${formatAmountText(body.amountCents)}`
}
