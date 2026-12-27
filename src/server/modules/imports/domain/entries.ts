/**
 * Lote normalizado de lançamentos (ADR-033). É o formato único de entrada para quem já fez a
 * leitura do extrato fora do app: o script de carga local e a tool `import_entries` do MCP.
 * Domínio puro: sem banco e sem relógio. Dinheiro em centavos; datas `AAAA-MM-DD`.
 */
import { createHash } from 'node:crypto'

import { REFUND_TAG } from '@/server/modules/reports/domain/refund'

export const ENTRY_KINDS = ['expense', 'income', 'refund'] as const
/**
 * `expense`: saída. `income`: entrada. `refund`: estorno ou crédito que abate uma despesa
 * (entra na conta, mas reduz o gasto da categoria em vez de contar como renda).
 */
export type EntryKind = (typeof ENTRY_KINDS)[number]

export const ENTRY_STATUSES = ['CLEARED', 'PENDING', 'PLANNED'] as const
export type EntryStatus = (typeof ENTRY_STATUSES)[number]

/** Marca os estornos: relatórios abatem da despesa da categoria os ajustes com esta tag. */
export { REFUND_TAG }

export const MAX_ENTRIES_PER_BATCH = 2000
export const MAX_ENTRY_CENTS = 2_000_000_000

export interface ImportEntryInput {
  /** Identificador estável na origem; com `source` forma a chave que evita duplicar. */
  externalId: string
  /** Dia do lançamento, `AAAA-MM-DD`. */
  date: string
  /** Valor em centavos, sempre positivo; o sentido vem de `kind`. */
  amountCents: number
  kind: EntryKind
  /** Nome da conta (sem diferenciar maiúsculas). */
  account: string
  /** Chave ou nome da categoria; ausente ou desconhecida vai para revisão. */
  category?: string | null
  description: string
  /** Padrão `CLEARED`. `PENDING`: ainda não confirmado. `PLANNED`: previsto. */
  status?: EntryStatus
  tags?: string[]
  notes?: string | null
}

export interface PlannedEntry {
  externalId: string
  importHash: string
  date: Date
  ledgerKind: 'EXPENSE' | 'INCOME' | 'ADJUSTMENT'
  /** Valor como o ledger espera: módulo para despesa e receita, assinado para ajuste. */
  ledgerAmount: number
  accountKey: string
  categoryRef: string | null
  description: string
  status: EntryStatus
  tags: string[]
  notes: string | null
}

export interface EntryIssue {
  index: number
  externalId: string | null
  message: string
  /** Aviso sobre um lançamento gravado: não é falha. */
  warning?: 'CARD_NOT_CONFIGURED'
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const SOURCE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Chave de comparação de nomes: sem espaços nas pontas, espaços internos colapsados, minúsculas. */
export function nameKey(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR')
}

export function isValidSource(source: string): boolean {
  return source.length <= 60 && SOURCE_PATTERN.test(source)
}

/** Hash de importação, único por usuário: o mesmo `source` + `externalId` nunca entra duas vezes. */
export function importHashFor(source: string, externalId: string): string {
  return createHash('sha256').update(`${source}\u0000${externalId}`).digest('hex')
}

/** Impressão digital do lote (ordem dos lançamentos não importa). */
export function batchFingerprint(
  source: string,
  entries: readonly ImportEntryInput[],
  /** Duplicados forçados depois que o lote já existia: viram um lote próprio. */
  forced: readonly string[] = [],
): string {
  const lines = entries
    .map((entry) =>
      [
        entry.externalId,
        entry.date,
        entry.amountCents,
        entry.kind,
        nameKey(entry.account),
        entry.category ? nameKey(entry.category) : '',
        entry.description.trim(),
        entry.status ?? 'CLEARED',
      ].join('\u0001'),
    )
    .sort()
  return createHash('sha256')
    .update([source, ...lines, ...[...forced].sort().map((id) => `forced:${id}`)].join('\n'))
    .digest('hex')
}

function parseDate(value: string): Date | null {
  if (!DATE_PATTERN.test(value)) return null
  const date = new Date(`${value}T12:00:00.000Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null
  return date
}

/**
 * Valida e traduz os lançamentos do lote para o que o ledger grava. Não consulta o banco:
 * conta e categoria saem como referência textual para o use-case resolver.
 */
export function planEntries(
  source: string,
  entries: readonly ImportEntryInput[],
): { planned: PlannedEntry[]; issues: EntryIssue[] } {
  const planned: PlannedEntry[] = []
  const issues: EntryIssue[] = []
  const seen = new Set<string>()

  entries.forEach((entry, index) => {
    const externalId = typeof entry.externalId === 'string' ? entry.externalId.trim() : ''
    const fail = (message: string) =>
      issues.push({ index, externalId: externalId || null, message })

    if (externalId.length === 0 || externalId.length > 200) {
      return fail('externalId obrigatório (até 200 caracteres).')
    }
    if (seen.has(externalId)) return fail('externalId repetido dentro do lote.')
    seen.add(externalId)

    const date = typeof entry.date === 'string' ? parseDate(entry.date) : null
    if (!date) return fail('Data inválida: use AAAA-MM-DD.')

    if (
      !Number.isInteger(entry.amountCents) ||
      entry.amountCents <= 0 ||
      entry.amountCents > MAX_ENTRY_CENTS
    ) {
      return fail('amountCents deve ser um inteiro positivo, em centavos.')
    }
    if (!(ENTRY_KINDS as readonly string[]).includes(entry.kind)) {
      return fail('kind deve ser expense, income ou refund.')
    }
    const status = entry.status ?? 'CLEARED'
    if (!(ENTRY_STATUSES as readonly string[]).includes(status)) {
      return fail('status deve ser CLEARED, PENDING ou PLANNED.')
    }
    const account = typeof entry.account === 'string' ? nameKey(entry.account) : ''
    if (account.length === 0) return fail('Informe a conta.')
    const description = typeof entry.description === 'string' ? entry.description.trim() : ''
    if (description.length === 0) return fail('Informe a descrição.')

    const category =
      typeof entry.category === 'string' && entry.category.trim().length > 0
        ? nameKey(entry.category)
        : null

    planned.push({
      externalId,
      importHash: importHashFor(source, externalId),
      date,
      ledgerKind:
        entry.kind === 'expense' ? 'EXPENSE' : entry.kind === 'income' ? 'INCOME' : 'ADJUSTMENT',
      ledgerAmount: entry.amountCents,
      accountKey: account,
      categoryRef: category,
      description: description.slice(0, 200),
      status,
      tags: [
        ...new Set([
          ...(entry.tags ?? []).map((tag) => tag.trim()).filter(Boolean),
          ...(entry.kind === 'refund' ? [REFUND_TAG] : []),
        ]),
      ],
      notes: entry.notes?.trim() ? entry.notes.trim() : null,
    })
  })

  return { planned, issues }
}
