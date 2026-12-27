import type { TxnLine } from '@/server/modules/reports'

export type TxnFilter = 'all' | 'out' | 'income' | 'refunds' | 'open'

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')

/** Filtro rápido + busca sem acento/caixa em descrição, categoria e conta. */
export function filterLines(
  lines: readonly TxnLine[],
  filter: TxnFilter,
  query: string,
): TxnLine[] {
  const needle = fold(query.trim())
  return lines.filter((line) => {
    if (filter === 'out' && line.amount >= 0) return false
    if (filter === 'income' && !(line.income && line.amount > 0)) return false
    if (filter === 'refunds' && !(line.refund && line.amount > 0)) return false
    if (filter === 'open' && line.status !== 'PENDING' && line.status !== 'PLANNED') return false
    if (!needle) return true
    return fold(`${line.description} ${line.category ?? ''} ${line.account}`).includes(needle)
  })
}

/** Como a exclusão adiada se apresenta se for recusada depois de o dono ter saído da linha. */
export function deletionSubject({ description, date }: Pick<TxnLine, 'description' | 'date'>) {
  return `Exclusão do lançamento "${description}" de ${date.slice(0, 10).split('-').reverse().join('/')}`
}

export interface DayGroup {
  date: string
  total: number
  lines: TxnLine[]
}

/** Agrupa por dia preservando a ordem recebida. */
export function groupByDay(lines: readonly TxnLine[]): DayGroup[] {
  const groups: DayGroup[] = []
  for (const line of lines) {
    const last = groups.at(-1)
    if (last && last.date === line.date) {
      last.lines.push(line)
      last.total += line.amount
    } else {
      groups.push({ date: line.date, total: line.amount, lines: [line] })
    }
  }
  return groups
}
