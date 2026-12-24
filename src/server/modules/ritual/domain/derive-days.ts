import type { RitualDayInput } from './streak'

/**
 * Sem tabela de ritual: um dia conta como registrado quando houve lançamento feito pelo dono
 * naquele dia, e como revisado quando nada ainda pendente entrou até ele. É um piso: o histórico
 * de quando cada item foi revisado não é guardado.
 */
export function deriveDays(input: {
  loggedDates: string[]
  /** Dia de criação do item pendente mais antigo; `null` com a fila vazia. */
  oldestPendingDate: string | null
}): RitualDayInput[] {
  return [...new Set(input.loggedDates)].map((date) => ({
    date,
    loggedDone: true,
    inboxDone: input.oldestPendingDate === null || date < input.oldestPendingDate,
  }))
}
