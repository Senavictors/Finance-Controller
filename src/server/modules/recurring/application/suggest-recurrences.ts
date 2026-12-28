import { addDays } from '../domain/dates'
import {
  detectRecurrences,
  isDismissed,
  type RecurrenceSuggestion,
} from '../domain/detect-recurrences'
import {
  buildKnownCommitments,
  splitByKnown,
  type MatchedCommitment,
} from '../domain/known-commitments'
import {
  HISTORY_DAYS,
  resolveDay,
  toRecurrenceSeries,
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
  const nameById = (items: ReadonlyArray<{ id: string; name: string }>) =>
    new Map(items.map((item) => [item.id, item.name]))
  const accountNames = nameById(accounts)
  const categoryNames = nameById(categories)
  const merchantNames = nameById(merchants)

  const detected = detectRecurrences(txns, { today }).map(
    (s): SuggestionView => ({
      ...s,
      nome: (s.estabelecimentoId && merchantNames.get(s.estabelecimentoId)) || s.nome,
      conta: accountNames.get(s.contaId) ?? '',
      categoria: s.categoriaId ? (categoryNames.get(s.categoriaId) ?? null) : null,
    }),
  )
  const known = buildKnownCommitments({
    today,
    series: series.map(toRecurrenceSeries),
    txns,
    loanInstallments,
  })
  return { detected, known }
}

export async function suggestRecurrences(
  userId: string,
  deps: RecurrenceInsightDeps,
  opts: { today?: string } = {},
): Promise<SuggestRecurrencesResult> {
  const today = resolveDay(deps, opts.today)
  const [{ detected, known }, dismissals] = await Promise.all([
    detectForUser(userId, deps, today),
    deps.dismissals.list(userId),
  ])
  const dismissed = new Set(dismissals.flatMap((d) => d.chaves))
  const visible = detected.filter((s) => !isDismissed(s, dismissed))
  // O casamento devolve os mesmos objetos recebidos: nome de conta e categoria seguem juntos.
  const { sugestoes, jaCadastradas } = splitByKnown(visible, known) as Pick<
    SuggestRecurrencesResult,
    'sugestoes' | 'jaCadastradas'
  >
  return { hoje: today, sugestoes, jaCadastradas, dispensadas: detected.length - visible.length }
}
