import { addDays } from '../domain/dates'
import {
  detectRecurrences,
  matchDismissals,
  type RecurrenceSuggestion,
} from '../domain/detect-recurrences'
import {
  buildKnownCommitments,
  splitByKnown,
  type MatchedCommitment,
} from '../domain/known-commitments'
import type {
  RecurrenceAccount,
  RecurrenceLoanInstallment,
  RecurrenceTxn,
} from '../domain/recurrence-data'
import type { SeriesRecord } from './ports'
import {
  HISTORY_DAYS,
  resolveDay,
  toRecurrenceSeries,
  type Dismissal,
  type RecurrenceInsightDeps,
} from './insight-ports'

export type SuggestionView = RecurrenceSuggestion & { conta: string; categoria: string | null }

export interface SuggestRecurrencesResult {
  hoje: string
  sugestoes: SuggestionView[]
  /** Detectados que já têm cadastro, com o que casou. */
  jaCadastradas: Array<SuggestionView & { casouCom: MatchedCommitment }>
  /** Quantas sugestões ficaram escondidas por dispensa. */
  dispensadas: number
}

export interface DetectionData {
  txns: readonly RecurrenceTxn[]
  series: readonly SeriesRecord[]
  accounts: readonly RecurrenceAccount[]
  categories: ReadonlyArray<{ id: string; name: string }>
  merchants: ReadonlyArray<{ id: string; name: string }>
  loanInstallments: readonly RecurrenceLoanInstallment[]
}

/** Detecção sobre dados já lidos: sugestões com nomes e os cadastros para "sem repetir". */
export function detectFrom(data: DetectionData, today: string) {
  const nameById = (items: ReadonlyArray<{ id: string; name: string }>) =>
    new Map(items.map((item) => [item.id, item.name]))
  const accountNames = nameById(data.accounts)
  const categoryNames = nameById(data.categories)
  const merchantNames = nameById(data.merchants)

  const detected = detectRecurrences(data.txns, { today }).map(
    (s): SuggestionView => ({
      ...s,
      nome: (s.estabelecimentoId && merchantNames.get(s.estabelecimentoId)) || s.nome,
      conta: accountNames.get(s.contaId) ?? '',
      categoria: s.categoriaId ? (categoryNames.get(s.categoriaId) ?? null) : null,
    }),
  )
  const known = buildKnownCommitments({
    today,
    series: data.series.map(toRecurrenceSeries),
    txns: data.txns,
    loanInstallments: data.loanInstallments,
  })
  return { detected, known }
}

/** Todas as detectadas, com nomes, sem filtrar dispensa nem cadastro. */
export async function detectForUser(userId: string, deps: RecurrenceInsightDeps, today: string) {
  const [txns, series, accounts, categories, merchants, loanInstallments] = await Promise.all([
    deps.reader.listTransactions(userId, { from: addDays(today, -HISTORY_DAYS) }),
    deps.series.listSeries(userId),
    deps.reader.listAccounts(userId),
    deps.reader.listCategories(userId),
    deps.reader.listMerchants(userId),
    deps.reader.listLoanInstallments(userId),
  ])
  return detectFrom({ txns, series, accounts, categories, merchants, loanInstallments }, today)
}

/** Tira as dispensadas e separa o que já tem cadastro. */
export function buildSuggestions(
  { detected, known }: ReturnType<typeof detectFrom>,
  dismissals: readonly Dismissal[],
  today: string,
): SuggestRecurrencesResult {
  const hidden = new Set(matchDismissals(detected, dismissals).values())
  const visible = detected.filter((s) => !hidden.has(s))
  // O casamento devolve os mesmos objetos recebidos: nome de conta e categoria seguem juntos.
  const { sugestoes, jaCadastradas } = splitByKnown(visible, known) as Pick<
    SuggestRecurrencesResult,
    'sugestoes' | 'jaCadastradas'
  >
  return { hoje: today, sugestoes, jaCadastradas, dispensadas: hidden.size }
}

export async function suggestRecurrences(
  userId: string,
  deps: RecurrenceInsightDeps,
  opts: { today?: string } = {},
): Promise<SuggestRecurrencesResult> {
  const today = resolveDay(deps, opts.today)
  const [detection, dismissals] = await Promise.all([
    detectForUser(userId, deps, today),
    deps.dismissals.list(userId),
  ])
  return buildSuggestions(detection, dismissals, today)
}
