import { addDays } from './calendar'

/**
 * Início de ciclo livre para uma fatura. `(cartão, periodStart)` é único no banco: depois de
 * uma troca de dias, o ciclo calculado para uma chave pode começar no mesmo dia que o de outra
 * fatura já gravada (ex.: mesmo fechamento com o vencimento em outro mês, ou fechamentos 28 e
 * 29 em meses curtos). Nesse caso o início avança um dia até ficar livre; fechamento,
 * vencimento e `statementKey` não mudam. `taken` são os `getTime()` dos inícios ocupados.
 */
export function firstFreePeriodStart(periodStart: Date, taken: ReadonlySet<number>): Date {
  let start = periodStart
  while (taken.has(start.getTime())) start = addDays(start, 1)
  return start
}
