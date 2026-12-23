/**
 * Parser quick-add (ADR-024, camada 0): uma linha de texto vira um `Draft`.
 * Puro, sem rede, roda no cliente e no servidor. Nunca lança.
 *
 * Ordem de consumo dos tokens: tags, parcelas, data, contas, valores, tipo
 * (transferência e palavras-chave). O que sobra é a descrição.
 */
import { buildAliasIndex, findAccounts, type AccountMatch } from './accounts'
import { matchAmountAt, MAX_AMOUNT_CENTS, type AmountMatch, type AmountResult } from './amount'
import { findDate, resolveDate } from './dates'
import { DEFAULT_MAX_INSTALLMENTS, findInstallments } from './installments'
import {
  CURRENCY_WORDS,
  EXPENSE_VERBS,
  FOREIGN_CURRENCY,
  INCOME_NOUNS,
  INCOME_VERBS,
  ORIGIN_PREPOSITIONS,
  PIX_WORD,
  REFUND_WORDS,
  TRANSFER_SEPARATORS,
  TRANSFER_WORDS,
} from './keywords'
import { tokenize, type Token } from './normalize'
import { parseTag } from './tags'
import type {
  Draft,
  DraftInstallments,
  DraftKind,
  DraftWarning,
  FieldKey,
  ParseContext,
  TokenSpan,
} from './types'

/** Limite de texto processado; o excedente é ignorado. */
export const MAX_TEXT_LENGTH = 500
/** Abaixo disso o Draft pede o fallback (FC2-F5-03). */
export const FALLBACK_THRESHOLD = 0.6

const AMBIGUITY_PENALTY = 0.15

type Used = TokenSpan['field']

/** Corta no limite sem partir a última palavra (um valor pela metade seria outro valor). */
function truncate(text: string): string {
  if (text.length <= MAX_TEXT_LENGTH) return text
  const head = text.slice(0, MAX_TEXT_LENGTH + 1)
  const lastSpace = head.search(/\s\S*$/)
  return lastSpace > 0 ? head.slice(0, lastSpace) : text.slice(0, MAX_TEXT_LENGTH)
}

export function parseQuickAdd(text: string, ctx: ParseContext): Draft {
  if (text.trim() === '') return emptyDraft(text, ctx)

  const input = truncate(text)
  const tokens = tokenize(input)
  const used: (Used | null)[] = tokens.map(() => null)
  const groups: { from: number; to: number; field: Used }[] = []
  const warnings: DraftWarning[] = []
  if (input !== text) warnings.push({ code: 'TEXT_TRUNCATED' })

  const free = (i: number) => i < tokens.length && used[i] === null
  const consume = (from: number, to: number, field: Used) => {
    for (let i = from; i <= to; i++) used[i] = field
    groups.push({ from, to, field })
  }
  const original = (token: Token) => input.slice(token.start, token.end)

  // Moeda estrangeira não é convertida: o valor fica nulo para ninguém gravar dólar como real.
  const foreignCurrency = tokens.some((token) => FOREIGN_CURRENCY.test(token.core))
  if (foreignCurrency) warnings.push({ code: 'FOREIGN_CURRENCY_UNSUPPORTED' })

  // Tags
  const tags: string[] = []
  tokens.forEach((token, i) => {
    const tag = token.core.includes('#') ? parseTag(original(token)) : null
    if (tag === null) return
    if (!tags.includes(tag)) tags.push(tag)
    consume(i, i, 'tag')
  })

  const aliases = buildAliasIndex(ctx.accounts)

  // Parcelas
  const maxInstallments = ctx.maxInstallments ?? DEFAULT_MAX_INSTALLMENTS
  const parcel = findInstallments(tokens, free, (word) => aliases.has(word))
  let perTotal: AmountResult | null = null
  let installments: DraftInstallments | null = null
  if (parcel) {
    consume(parcel.from, parcel.to, 'installments')
    const { count, per } = parcel
    if (per) perTotal = multiply(per, count)
    if (count !== 1) {
      if (count < 2 || count > maxInstallments) {
        warnings.push({ code: 'INSTALLMENTS_OUT_OF_RANGE', detail: String(count) })
      } else if (!per) {
        installments = { count, mode: 'TOTAL', perInstallmentCents: null }
      } else if (perTotal && 'cents' in perTotal) {
        installments = {
          count,
          mode: 'PER_INSTALLMENT',
          perInstallmentCents: perTotal.cents / count,
        }
      }
    }
  }

  // Data
  let date = ctx.today
  let dateSource: Draft['dateSource'] = 'DEFAULT'
  const dateMatch = findDate(tokens, free)
  if (dateMatch) {
    consume(dateMatch.from, dateMatch.to, 'date')
    const resolved = resolveDate(dateMatch.expression, ctx.today)
    if (resolved === null) {
      warnings.push({ code: 'INVALID_DATE', detail: dateMatch.expression })
    } else {
      date = resolved
      dateSource = 'TEXT'
      if (resolved > ctx.today) warnings.push({ code: 'DATE_IN_FUTURE' })
    }
  }

  // Contas (só localiza; o papel de cada uma depende do tipo)
  const accounts = findAccounts(tokens, aliases, free)
  const inAccount = (i: number) => accounts.some((match) => i >= match.from && i <= match.to)

  // Valores
  const amounts: AmountMatch[] = []
  for (let i = 0; i < tokens.length; i++) {
    const match = matchAmountAt(tokens, i, (k) => free(k) && !inAccount(k))
    if (!match) continue
    amounts.push(match)
    i = match.to
  }
  const chosen = perTotal ? null : (amounts[0] ?? null)
  if (chosen) consume(chosen.from, chosen.to, 'amount')
  // `2400 10x de 240`: o total escrito também sai da descrição; vale o das parcelas.
  const perCents = perTotal && 'cents' in perTotal ? perTotal.cents : null
  const matchesParcels = (match: AmountMatch) =>
    'cents' in match.result && match.result.cents === perCents
  const statedTotal = perCents === null ? undefined : (amounts.find(matchesParcels) ?? amounts[0])
  if (statedTotal) consume(statedTotal.from, statedTotal.to, 'amount')
  const amountResult = perTotal ?? chosen?.result ?? null
  let amountCents: number | null = null
  if (amountResult) {
    if ('cents' in amountResult) amountCents = amountResult.cents
    else {
      const code = amountResult.error === 'ZERO' ? 'ZERO_AMOUNT' : 'AMBIGUOUS_AMOUNT'
      warnings.push({ code })
    }
  }
  // Um total igual à soma das parcelas é o mesmo valor dito duas vezes.
  const repeated = statedTotal && matchesParcels(statedTotal) ? 1 : 0
  if (amounts.length + (perTotal ? 1 : 0) - repeated > 1) {
    warnings.push({ code: 'MULTIPLE_AMOUNTS' })
  }
  if (foreignCurrency) amountCents = null

  // Tipo
  const has = (words: ReadonlySet<string>) =>
    tokens.some((token, i) => free(i) && !inAccount(i) && words.has(token.core))
  const isRefund = has(REFUND_WORDS)
  const forcedExpense = !isRefund && has(EXPENSE_VERBS)
  const incomeSignal =
    has(INCOME_VERBS) || has(INCOME_NOUNS) || (chosen !== null && chosen.plus === true)
  const hasTransferWord = has(TRANSFER_WORDS)
  const hasPix = has(new Set([PIX_WORD]))

  // RN-09: separador só vale quando a próxima palavra livre começa uma conta.
  let separator = -1
  let destination: AccountMatch | undefined
  for (let i = 0; i < tokens.length && !destination; i++) {
    if (!free(i) || !TRANSFER_SEPARATORS.has(tokens[i].raw)) continue
    let next = i + 1
    while (next < tokens.length && !free(next)) next++
    destination = accounts.find((match) => match.from === next)
    if (destination) separator = i
  }
  const originBefore = accounts.some((match) => match.to < separator)

  let isTransfer = false
  if (!isRefund) {
    if (hasTransferWord) isTransfer = true
    else if (!forcedExpense) {
      if (destination) isTransfer = originBefore || (!hasPix && !incomeSignal)
      else isTransfer = hasPix && !incomeSignal && accounts.length >= 2
    }
  }

  let kind: DraftKind = 'EXPENSE'
  if (isTransfer) kind = 'TRANSFER'
  else if (isRefund || (!forcedExpense && incomeSignal)) kind = 'INCOME'

  // Papéis das contas
  let originMatch: AccountMatch | undefined = accounts[0]
  let destinationMatch: AccountMatch | undefined
  if (isTransfer) {
    if (destination) {
      destinationMatch = destination
      originMatch = accounts.find((match) => match !== destination)
      consume(separator, separator, 'kind')
    } else {
      destinationMatch = accounts[1]
    }
  }

  const resolveAccount = (match: AccountMatch, field: 'account' | 'toAccount') => {
    consume(match.from, match.to, field)
    if (match.ids.length === 1) return match.ids[0]
    warnings.push({ code: 'AMBIGUOUS_ACCOUNT', candidates: [...match.ids] })
    return null
  }

  const originId = originMatch ? resolveAccount(originMatch, 'account') : null
  let toId = destinationMatch ? resolveAccount(destinationMatch, 'toAccount') : null
  let account: Draft['account'] = originId ? { id: originId, source: 'TEXT' } : null

  // A conta padrão só entra se o texto não citou a origem, e nunca igual ao destino.
  const fallbackId = ctx.defaultAccountId
  if (
    !originMatch &&
    fallbackId &&
    fallbackId !== toId &&
    ctx.accounts.some((candidate) => candidate.id === fallbackId)
  ) {
    account = { id: fallbackId, source: 'DEFAULT' }
  }
  if (toId !== null && account?.id === toId) {
    warnings.push({ code: 'SAME_ACCOUNT' })
    toId = null
  }

  // Palavras-gatilho que saem da descrição
  let incomeVerb: Token | null = null
  tokens.forEach((token, i) => {
    if (!free(i)) return
    const word = token.core
    const isOriginPreposition =
      isTransfer && originMatch?.from === i + 1 && ORIGIN_PREPOSITIONS.has(word)
    // Moeda solta (`50 r$ nubank`) não descreve nada.
    if (CURRENCY_WORDS.has(word)) return consume(i, i, 'amount')
    if (INCOME_VERBS.has(word)) incomeVerb ??= token
    if (
      EXPENSE_VERBS.has(word) ||
      INCOME_VERBS.has(word) ||
      REFUND_WORDS.has(word) ||
      (isTransfer && (TRANSFER_WORDS.has(word) || word === PIX_WORD)) ||
      isOriginPreposition
    ) {
      consume(i, i, 'kind')
    }
  })

  // Descrição (RN-11)
  const rest = tokens.filter((_, i) => free(i))
  let description = rest.map(original).join(' ')
  if (description === '' && incomeVerb && kind === 'INCOME') description = original(incomeVerb)
  for (let i = 0; i < tokens.length; i++) {
    if (!free(i)) continue
    let to = i
    while (free(to + 1)) to++
    groups.push({ from: i, to, field: 'description' })
    i = to
  }

  const toAccount = isTransfer && toId ? { id: toId } : null
  const missing: FieldKey[] = []
  if (amountCents === null) missing.push('amount')
  if (!isTransfer && description === '') missing.push('description')
  if (!account) missing.push('account')
  if (isTransfer && !toAccount) missing.push('toAccount')

  const confidence = scoreConfidence({
    hasAmount: amountCents !== null,
    hasDescription: description !== '',
    account,
    toAccount,
    isTransfer,
    ambiguities: warnings.filter(
      ({ code }) => code.startsWith('AMBIGUOUS_') || code === 'MULTIPLE_AMOUNTS',
    ).length,
  })

  return {
    rawText: text,
    kind,
    isRefund,
    amountCents,
    installments,
    description,
    account,
    toAccount,
    date,
    dateSource,
    tags,
    confidence,
    missing,
    warnings,
    needsFallback:
      confidence < FALLBACK_THRESHOLD ||
      amountCents === null ||
      (!isTransfer && description === ''),
    spans: groups
      .map(({ from, to, field }) => {
        const start = tokens[from].start
        const end = tokens[to].end
        return { field, start, end, text: input.slice(start, end) }
      })
      .sort((a, b) => a.start - b.start),
  }
}

/** Total de `count` parcelas de valor `per`. */
function multiply(per: AmountResult, count: number): AmountResult | null {
  if (!('cents' in per)) return per
  if (count < 1) return null
  const total = per.cents * count
  return total > MAX_AMOUNT_CENTS ? { error: 'AMBIGUOUS' } : { cents: total }
}

function scoreConfidence(input: {
  hasAmount: boolean
  hasDescription: boolean
  account: Draft['account']
  toAccount: Draft['toAccount']
  isTransfer: boolean
  ambiguities: number
}): number {
  const origin = input.account ? (input.account.source === 'DEFAULT' ? 0.5 : 1) : 0
  const accountTerm = input.isTransfer ? (origin + (input.toAccount ? 1 : 0)) / 2 : origin
  const score =
    0.4 * Number(input.hasAmount) +
    0.25 * Number(input.hasDescription) +
    0.25 * accountTerm +
    0.1 * Number(input.ambiguities === 0) -
    AMBIGUITY_PENALTY * input.ambiguities
  return Math.round(Math.min(1, Math.max(0, score)) * 100) / 100
}

function emptyDraft(text: string, ctx: ParseContext): Draft {
  return {
    rawText: text,
    kind: 'EXPENSE',
    isRefund: false,
    amountCents: null,
    installments: null,
    description: '',
    account: null,
    toAccount: null,
    date: ctx.today,
    dateSource: 'DEFAULT',
    tags: [],
    confidence: 0,
    missing: ['amount', 'description', 'account'],
    warnings: [],
    needsFallback: true,
    spans: [],
  }
}
