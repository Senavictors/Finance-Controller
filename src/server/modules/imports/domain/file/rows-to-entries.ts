/**
 * Traduz as linhas lidas de um arquivo para o lote normalizado (ADR-033), que `importEntries`
 * grava. Domínio puro.
 */
import type { OwnerIdentifiers } from '@/server/modules/owner-identifiers/domain/identifiers'

import type { EntryKind, ImportEntryInput } from '../entries'
import { matchOwner, type OwnerMatch } from '../owner-match'
import { inferNonSpendingKind, isRefundDescription } from './classify'
import { rowExternalIds } from './import-hash'
import { stripSensitive } from './pdf/shared'
import {
  cleanDescription,
  type ImportWarning,
  type ParsedRow,
  type ParsedRowKind,
  type ParsedStatementMeta,
} from './types'

export interface RowsToEntriesInput {
  rows: readonly ParsedRow[]
  account: { id: string; name: string; type: string }
  /** Resumo da fatura, quando o arquivo traz: limita a data das parcelas ao ciclo. */
  statement?: ParsedStatementMeta
  /** Cadastro do dono (FC2-EX-21); só vale em conta que não é cartão. */
  identifiers?: OwnerIdentifiers
}

export interface RowsToEntriesResult {
  source: string
  entries: ImportEntryInput[]
  /** Zeros e movimentos que não são gasto nem renda, pagamentos de fatura inclusive. */
  ignored: number
  /**
   * Saídas de conta que o arquivo marca como pagamento de fatura (contadas em `ignored`): quem
   * grava decide se viram pagamento de verdade (FC2-EX-20).
   */
  cardPayments: ImportEntryInput[]
  /** Os demais itens de `ignored`, um a um. */
  skipped: SkippedLine[]
  /** Linhas cuja contraparte é o dono, por `externalId` (FC2-EX-21). */
  ownerMatches: Map<string, OwnerMatch>
  warnings: ImportWarning[]
}

export interface SkippedLine {
  date: string
  /** Centavos, assinado. */
  amountCents: number
  description: string
  reason: 'ZERO_AMOUNT' | 'NON_SPENDING'
}

/** Estável por conta: arquivos com período sobreposto deduplicam linha a linha. */
export function importSourceForAccount(accountId: string): string {
  return `arquivo-${accountId.toLowerCase().replace(/[^a-z0-9]/g, '')}`
}

function isNonSpending(row: ParsedRow, isCard: boolean): boolean {
  const { marker } = row.hints ?? {}
  const kind = row.hints?.kind
  if (kind === 'CARD_PAYMENT' || kind === 'TRANSFER') return true
  // OFX e CSV não dizem o tipo, e o PDF só marca o que reconhece: a descrição decide o resto.
  if (inferNonSpendingKind(row.description, isCard)) return true
  return row.amountCents > 0 && (marker === 'DEBT_DISBURSEMENT' || marker === 'PIX_CREDIT')
}

function isIncompatible(hint: ParsedRowKind, amountCents: number, isCard: boolean): boolean {
  if (amountCents < 0) return hint === 'INCOME' || hint === 'REFUND'
  return !isCard && (hint === 'EXPENSE' || hint === 'FEE' || hint === 'INTEREST')
}

const DAY_MS = 24 * 60 * 60 * 1000

const INSTALLMENT_LABEL = /\bparc(?:ela)?\.?\s*(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})\b/i

/**
 * Parcela escrita com rótulo na descrição ("Parcela 2/10"). Um "05/12" solto no fim não vale: em
 * extrato e planilha pode ser uma data.
 */
export function installmentFrom(description: string) {
  const match = INSTALLMENT_LABEL.exec(description)
  if (!match) return undefined
  const [current, total] = [Number(match[1]), Number(match[2])]
  return total >= 2 && current >= 1 && current <= total ? { current, total } : undefined
}

/**
 * Limpa o que entra no banco e na chave de dedupe: tira CPF, agência, conta e final de cartão da
 * descrição (o memo de OFX e CSV costuma trazer) e reconhece a parcela quando o parser não trouxe.
 */
function prepareRows(rows: readonly ParsedRow[]): ParsedRow[] {
  return rows.map((row) => {
    const description = cleanDescription(stripSensitive(row.description))
    const installment = row.hints?.installment ?? installmentFrom(description)
    return {
      ...row,
      description,
      ...(installment ? { hints: { ...row.hints, installment } } : {}),
    }
  })
}

function addMonths(date: Date, months: number): Date {
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1, 12))
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12),
  ).getUTCDate()
  target.setUTCDate(Math.min(date.getUTCDate(), lastDay))
  return target
}

/**
 * Dia em que a parcela foi cobrada. A fatura costuma listar a parcela N com a data da compra
 * original; gravada assim, ela cairia no mês (e na fatura) da compra. A parcela N é cobrada N-1
 * meses depois, sempre dentro do ciclo da fatura (do dia seguinte ao fechamento anterior até o
 * fechamento). Só vale quando o arquivo informa o ciclo da fatura:
 * sem isso não dá para saber se a data já é a da cobrança, e ela fica como veio. A chave de
 * dedupe continua com a data do arquivo.
 */
function chargeDate(row: ParsedRow, isCard: boolean, statement?: ParsedStatementMeta): Date {
  const installment = row.hints?.installment
  if (!isCard || !installment || installment.current <= 1) return row.date
  const cycleEnd = statement?.periodEnd ?? statement?.closingDate
  if (!cycleEnd) return row.date
  // O ciclo começa no dia seguinte ao fechamento anterior.
  const cycleStart = statement?.periodStart ?? new Date(addMonths(cycleEnd, -1).getTime() + DAY_MS)
  const time = row.date.getTime()
  if (time >= cycleStart.getTime() && time <= cycleEnd.getTime()) return row.date
  const shifted = addMonths(row.date, installment.current - 1).getTime()
  return new Date(Math.min(Math.max(shifted, cycleStart.getTime()), cycleEnd.getTime()))
}

export function rowsToEntries(input: RowsToEntriesInput): RowsToEntriesResult {
  const { account, statement } = input
  const isCard = account.type === 'CREDIT_CARD'
  const rows = prepareRows(input.rows)
  // Antes de descartar qualquer linha, para a ocorrência não mudar.
  const externalIds = rowExternalIds(rows)
  const entries: ImportEntryInput[] = []
  let zeros = 0
  let nonSpending = 0
  let ignoredHints = 0
  const cardPayments: ImportEntryInput[] = []
  const skipped: SkippedLine[] = []
  const ownerMatches = new Map<string, OwnerMatch>()
  const skip = (row: ParsedRow, reason: SkippedLine['reason']) =>
    skipped.push({
      date: row.date.toISOString().slice(0, 10),
      amountCents: row.amountCents,
      description: row.description || 'Sem descrição',
      reason,
    })

  rows.forEach((row, index) => {
    if (row.amountCents === 0) {
      zeros += 1
      skip(row, 'ZERO_AMOUNT')
      return
    }
    const source = input.rows[index]!
    const own =
      input.identifiers && !isCard
        ? matchOwner(source.original ?? source.description, input.identifiers)
        : null
    if (own) ownerMatches.set(externalIds[index]!, own)
    // "Mesma titularidade" com o dono identificado segue para o fluxo de transferência.
    if (isNonSpending(row, isCard) && (!own || row.hints?.kind === 'CARD_PAYMENT')) {
      nonSpending += 1
      const payment =
        !isCard &&
        row.amountCents < 0 &&
        (row.hints?.kind === 'CARD_PAYMENT' ||
          inferNonSpendingKind(row.description, false) === 'CARD_PAYMENT')
      if (payment) {
        cardPayments.push({
          externalId: externalIds[index]!,
          date: row.date.toISOString().slice(0, 10),
          amountCents: -row.amountCents,
          kind: 'expense',
          account: account.name,
          description: row.description || 'Pagamento de fatura',
          status: 'CLEARED',
        })
      } else {
        skip(row, 'NON_SPENDING')
      }
      return
    }

    const { marker, installment, categoryHint } = row.hints ?? {}
    let hint = row.hints?.kind
    if (hint && isIncompatible(hint, row.amountCents, isCard)) {
      ignoredHints += 1
      hint = undefined
    }
    const kind: EntryKind =
      row.amountCents < 0
        ? 'expense'
        : hint === 'REFUND' || isCard || isRefundDescription(row.description)
          ? 'refund'
          : 'income'

    const tags: string[] = []
    if (hint === 'INTEREST') tags.push('juros')
    if (hint === 'FEE') tags.push('tarifa')
    if (marker === 'INTERNATIONAL') tags.push('internacional')
    if (marker === 'PIX_CREDIT' && row.amountCents < 0) tags.push('pix-no-credito')

    const category = categoryHint?.trim()
    entries.push({
      externalId: externalIds[index]!,
      date: chargeDate(row, isCard, statement).toISOString().slice(0, 10),
      amountCents: Math.abs(row.amountCents),
      kind,
      account: account.name,
      description: row.description || 'Sem descrição',
      status: 'CLEARED',
      ...(category ? { category } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(installment ? { notes: `Parcela ${installment.current}/${installment.total}` } : {}),
    })
  })

  const warnings: ImportWarning[] = []
  if (zeros > 0) {
    warnings.push({
      code: 'ZERO_AMOUNT',
      message: `Linhas com valor zero que ficaram de fora: ${zeros}.`,
    })
  }
  if (nonSpending > 0) {
    warnings.push({
      code: 'NON_SPENDING_IGNORED',
      message:
        `Movimentos que ficaram de fora: ${nonSpending}. Pagamento de fatura, transferência ` +
        'entre contas próprias e dinheiro de empréstimo não são gasto nem renda.',
    })
  }
  if (ignoredHints > 0) {
    warnings.push({
      code: 'HINT_IGNORED',
      message: `Linhas em que o tipo sugerido contradiz o sinal do valor: ${ignoredHints}. Valeu o sinal.`,
    })
  }

  return {
    source: importSourceForAccount(account.id),
    entries,
    ignored: zeros + nonSpending,
    cardPayments,
    skipped,
    ownerMatches,
    warnings,
  }
}
