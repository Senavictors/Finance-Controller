/**
 * Um valor do arquivo que o dono lançou dividido (FC2-EX-20): existe um grupo de lançamentos do
 * mesmo dia, conta e sinal cuja soma é o valor? Domínio puro.
 */

/** Teto da busca: os maiores candidatos do dia menores que o valor. */
export const DAY_SUM_MAX_CANDIDATES = 12
export const DAY_SUM_MAX_PARTS = 6

/**
 * Devolve o menor grupo (2 a `DAY_SUM_MAX_PARTS` itens) que soma exatamente `target`, ou `null`.
 * Quem chama entrega só candidatos da mesma conta e do mesmo dia, ainda não usados.
 */
export function findDaySum<T extends { amount: number }>(
  target: number,
  candidates: readonly T[],
): T[] | null {
  const goal = Math.abs(target)
  const pool = candidates
    .filter((item) => Math.sign(item.amount) === Math.sign(target) && Math.abs(item.amount) < goal)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .slice(0, DAY_SUM_MAX_CANDIDATES)

  const pick = (from: number, left: number, size: number): T[] | null => {
    if (size === 0) return left === 0 ? [] : null
    for (let at = from; at <= pool.length - size; at += 1) {
      const value = Math.abs(pool[at]!.amount)
      if (value > left) continue
      const rest = pick(at + 1, left - value, size - 1)
      if (rest) return [pool[at]!, ...rest]
    }
    return null
  }

  for (let size = 2; size <= Math.min(DAY_SUM_MAX_PARTS, pool.length); size += 1) {
    const found = pick(0, goal, size)
    if (found) return found
  }
  return null
}
