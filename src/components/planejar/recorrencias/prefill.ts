/** Sugestão detectada -> formulário de nova recorrência já preenchido. Puro. */
import type { PlanView } from '@/server/modules/budget'
import type { SuggestionView } from '@/server/modules/recurring'

import { emptyRecurringForm, type RecurringFormState } from '../recurring-form'

/** Folga depois da última cobrança, para não prever de novo a que já veio. */
const GAP_DAYS = 4

const iso = (date: Date) => date.toISOString().slice(0, 10)

function startDate(suggestion: SuggestionView, today: string): string {
  const last = suggestion.ocorrencias.reduce((max, o) => (o.data > max ? o.data : max), '')
  let floor = today
  if (last) {
    const after = new Date(`${last}T12:00:00Z`)
    after.setUTCDate(after.getUTCDate() + GAP_DAYS)
    if (iso(after) > floor) floor = iso(after)
  }
  const { periodicidade, mesAnual, diaTipico } = suggestion
  if (periodicidade !== 'anual' || mesAnual === null) return floor
  // Anual: dia e mês da regra saem da data inicial.
  const inYear = (year: number) => {
    const lastDay = new Date(Date.UTC(year, mesAnual, 0)).getUTCDate()
    return iso(new Date(Date.UTC(year, mesAnual - 1, Math.min(diaTipico, lastDay), 12)))
  }
  const year = Number(floor.slice(0, 4))
  return inYear(year) >= floor ? inYear(year) : inYear(year + 1)
}

export function formFromSuggestion(
  suggestion: SuggestionView,
  plan: Pick<PlanView, 'today' | 'accounts' | 'categories'>,
): RecurringFormState {
  // Conta ou categoria fora das listas (arquivada) fica em branco para o dono escolher.
  const account = plan.accounts.some((item) => item.id === suggestion.contaId)
  const category = plan.categories.some((item) => item.id === suggestion.categoriaId)
  return {
    ...emptyRecurringForm(plan.today, account ? suggestion.contaId : ''),
    name: suggestion.nome.slice(0, 60),
    amountCents: suggestion.valorTipicoCents,
    categoryId: category ? suggestion.categoriaId! : '',
    frequency: suggestion.periodicidade === 'anual' ? 'YEARLY' : 'MONTHLY_DAY',
    dayOfMonth: String(suggestion.diaTipico),
    dtstart: startDate(suggestion, plan.today),
  }
}
