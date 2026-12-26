import { alignCardSigns } from '../domain/file/classify'
import { decodeText, detectDelimiter, parseCsv, suggestCsvMapping } from '../domain/file/csv'
import { csvMappingSchema } from '../domain/file/csv-mapping'
import { detectFormat } from '../domain/file/detect-format'
import { parseOfx } from '../domain/file/ofx'
import { rowsToEntries } from '../domain/file/rows-to-entries'
import { batchFingerprint } from '../domain/entries'
import {
  FileImportError,
  MAX_IMPORT_FILE_BYTES,
  type ImportFileKind,
  type ImportWarning,
  type ParseResult,
  type PdfImportKind,
} from '../domain/file/types'
import { findSavedMapping, saveCsvMapping } from './csv-mappings'
import {
  importEntries,
  type DuplicateEntry,
  type PendingMatch,
  type ReconciledPeriodEntry,
} from './import-entries'
import type { FileImportDeps, ImportContext } from './ports'

/** Rótulo genérico do lote no histórico; nunca o nome do arquivo enviado. */
export const IMPORT_KIND_LABELS: Record<ImportFileKind, string> = {
  OFX: 'Extrato OFX',
  CSV: 'Planilha CSV',
  PDF_ITAU_EXTRATO: 'Extrato Itaú (PDF)',
  PDF_ITAU_FATURA: 'Fatura Itaú (PDF)',
  PDF_NUBANK_EXTRATO: 'Extrato Nubank (PDF)',
  PDF_NUBANK_FATURA: 'Fatura Nubank (PDF)',
}

/** Avisos por linha podem ser centenas; os demais (alertas de total, resumo) nunca são cortados. */
const MAX_LINE_WARNINGS = 50
const LINE_WARNING_CODES: ReadonlySet<string> = new Set(['ROW_ERROR', 'UNPARSED_LINE'])

function capWarnings(warnings: ImportWarning[]): ImportWarning[] {
  let lineWarnings = 0
  return warnings.filter(
    (warning) => !LINE_WARNING_CODES.has(warning.code) || ++lineWarnings <= MAX_LINE_WARNINGS,
  )
}

export interface ImportFileInput {
  /** Conteúdo do arquivo, só em memória: nunca vai para disco nem para log. */
  bytes: Uint8Array
  /** Conta de destino escolhida pelo dono. */
  accountId: string
  /** Tipo escolhido à mão; sem ele o formato é detectado pelo conteúdo. */
  kind?: ImportFileKind
  /** Mapeamento de colunas do CSV (validado aqui). */
  mapping?: unknown
  /** Senha do PDF protegido; usada só nesta leitura. */
  password?: string
  /** Só lê e conta, sem gravar nada (a prévia da tela). */
  dryRun?: boolean
  /** `false`: não guarda o mapeamento informado. Padrão: guarda, como a tela. */
  saveMapping?: boolean
  /** Identificadores de `duplicateEntries` a gravar mesmo assim (ver `importEntries`). */
  forceDuplicates?: readonly string[]
}

export interface ImportFileResult {
  dryRun: boolean
  kind: ImportFileKind
  batchId: string | null
  previousBatchId: string | null
  notice: string | null
  counts: {
    /** Linhas de lançamento lidas no arquivo. */
    total: number
    new: number
    duplicate: number
    /** Zeros e movimentos que não são gasto nem renda (pagamento de fatura, empréstimo). */
    ignored: number
    error: number
    /** Dos novos, quantos entram sem categoria (marcados para revisão). */
    uncategorized: number
  }
  period: { from: string; to: string } | null
  warnings: ImportWarning[]
  matchedPlanned: number
  pendingMatches: PendingMatch[]
  duplicateEntries: DuplicateEntry[]
  possibleDuplicates: DuplicateEntry[]
  reconciledPeriodEntries: ReconciledPeriodEntry[]
  reconciledPeriodTotal: number
  skippedByReconciledPeriod: number
  statement: {
    dueDate: string | null
    closingDate: string | null
    totalCents: number | null
  } | null
  /** `true` quando o CSV foi lido com o mapeamento salvo desta conta. */
  savedMapping: boolean
}

const isoDay = (date: Date | undefined) => (date ? date.toISOString().slice(0, 10) : null)

function isPdfKind(kind: ImportFileKind): kind is PdfImportKind {
  return kind.startsWith('PDF_')
}

async function parseFile(
  deps: FileImportDeps,
  input: ImportFileInput,
  userId: string,
): Promise<ParseResult & { savedMapping?: boolean }> {
  const { bytes, kind } = input
  const format = kind ? (isPdfKind(kind) ? 'PDF' : kind) : detectFormat(bytes)
  if (format === 'OFX') return parseOfx(bytes)
  if (format === 'PDF') {
    return deps.pdf.read(bytes, {
      password: input.password || undefined,
      kind: kind && isPdfKind(kind) ? kind : undefined,
    })
  }
  if (format === 'CSV') {
    if (input.mapping !== undefined && input.mapping !== null) {
      const mapping = csvMappingSchema.safeParse(input.mapping)
      if (!mapping.success) {
        throw new FileImportError(
          'MAPPING_INVALID',
          'O mapeamento das colunas está incompleto. Confira data, descrição e valor.',
        )
      }
      return parseCsv(bytes, mapping.data)
    }
    const saved = await findSavedMapping(deps.mappings, userId, input.accountId, bytes)
    if (saved) return { ...parseCsv(bytes, saved), savedMapping: true }
    const text = decodeText(bytes)
    const suggestion = suggestCsvMapping(text)
    if (!suggestion.mapping) {
      throw new FileImportError(
        'MAPPING_REQUIRED',
        'Não deu para reconhecer as colunas desta planilha. Indique quais são data, descrição e valor.',
        {
          headers: suggestion.headers,
          sampleRows: suggestion.sampleRows,
          suggestedMapping: null,
          hasHeader: suggestion.hasHeader,
          skipRows: suggestion.skipRows,
          delimiter: detectDelimiter(text) ?? ';',
        },
      )
    }
    return parseCsv(bytes, suggestion.mapping)
  }
  throw new FileImportError(
    'FORMAT_NOT_RECOGNIZED',
    'Não reconhecemos este arquivo. Envie um extrato em OFX, CSV ou PDF.',
  )
}

const brDay = (date: Date) => date.toISOString().slice(0, 10).split('-').reverse().join('/')

/** Aviso de "arquivo já importado". Só avisa: a deduplicação linha a linha continua valendo. */
async function previousImportWarning(
  deps: FileImportDeps,
  userId: string,
  accountId: string,
  converted: { source: string; entries: Parameters<typeof batchFingerprint>[1] },
): Promise<ImportWarning | null> {
  if (!deps.findPreviousImport) return null
  const days = converted.entries.map((entry) => entry.date).sort()
  const previous = await deps.findPreviousImport(userId, {
    fingerprint: batchFingerprint(converted.source, converted.entries),
    accountId,
    from: new Date(`${days[0]}T12:00:00.000Z`),
    to: new Date(`${days[days.length - 1]}T12:00:00.000Z`),
  })
  if (!previous) return null
  return {
    code: 'ALREADY_IMPORTED',
    message: previous.sameContent
      ? `Este arquivo já foi importado em ${brDay(previous.createdAt)}.`
      : `Já há uma importação desta conta com o mesmo período, de ${brDay(previous.createdAt)}. ` +
        'Se for o mesmo extrato em outro formato, ele pode duplicar.',
  }
}

/**
 * Importa um arquivo de extrato ou fatura (OFX, CSV ou PDF) para a conta escolhida. Lê em
 * memória, traduz as linhas para o lote normalizado e entrega a `importEntries`, que é o único
 * caminho de gravação (ADR-033). Reenviar o mesmo arquivo, ou outro com período sobreposto, não
 * duplica: a chave de cada linha é conta + data + valor + descrição + ocorrência. O mesmo vale
 * para o que já entrou por outro caminho (`domain/duplicates`).
 */
export async function importFile(
  deps: FileImportDeps,
  ctx: ImportContext,
  input: ImportFileInput,
): Promise<ImportFileResult> {
  if (input.bytes.byteLength === 0) {
    throw new FileImportError('FILE_EMPTY', 'O arquivo está vazio.')
  }
  if (input.bytes.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new FileImportError('FILE_TOO_LARGE', 'Arquivo maior que 4 MB. Exporte um período menor.')
  }

  // A conta é conferida antes de qualquer leitura do arquivo.
  const account = (await deps.accounts.list(ctx.userId)).find(
    (candidate) => candidate.id === input.accountId && !candidate.isArchived,
  )
  if (!account) {
    throw new FileImportError('ACCOUNT_NOT_FOUND', 'Conta não encontrada.')
  }
  const isCard = account.type === 'CREDIT_CARD'

  const parsed = await parseFile(deps, input, ctx.userId)
  if (parsed.kind.endsWith('_FATURA') && !isCard) {
    throw new FileImportError(
      'ACCOUNT_KIND_MISMATCH',
      'Este arquivo é uma fatura de cartão. Escolha a conta do cartão.',
    )
  }
  if (parsed.kind.endsWith('_EXTRATO') && isCard) {
    throw new FileImportError(
      'ACCOUNT_KIND_MISMATCH',
      'Este arquivo é um extrato de conta. Escolha a conta corrente, não o cartão.',
    )
  }
  if (parsed.rows.length === 0) {
    throw new FileImportError('NO_ROWS', 'Não encontramos lançamentos neste arquivo.')
  }

  // Planilha de cartão lida sem mapeamento do dono: a compra pode vir positiva.
  const chosenByOwner =
    (input.mapping !== undefined && input.mapping !== null) || parsed.savedMapping === true
  const aligned =
    parsed.kind === 'CSV' && isCard && !chosenByOwner
      ? alignCardSigns(parsed.rows)
      : { rows: parsed.rows, inverted: false }
  const signWarnings: ImportWarning[] = aligned.inverted
    ? [
        {
          code: 'SIGN_INVERTED',
          message:
            'Esta planilha lista as compras com valor positivo: tratamos como gasto. ' +
            'Confira na prévia; se estiver errado, não importe.',
        },
      ]
    : []

  const converted = rowsToEntries({
    rows: aligned.rows,
    account: { id: account.id, name: account.name, type: account.type ?? 'CHECKING' },
    statement: parsed.statement,
  })
  const dryRun = input.dryRun ?? false
  const readErrors =
    (parsed.unparsedLines ?? 0) +
    parsed.warnings.filter((warning) => warning.code === 'ROW_ERROR').length

  const savedWarnings: ImportWarning[] = parsed.savedMapping
    ? [{ code: 'SAVED_MAPPING', message: 'Usamos as colunas salvas para esta conta.' }]
    : []
  const result: ImportFileResult = {
    savedMapping: parsed.savedMapping === true,
    dryRun,
    kind: parsed.kind,
    batchId: null,
    previousBatchId: null,
    notice: null,
    counts: {
      total: parsed.rows.length,
      new: 0,
      duplicate: 0,
      ignored: converted.ignored,
      error: readErrors,
      uncategorized: 0,
    },
    period: null,
    matchedPlanned: 0,
    pendingMatches: [],
    duplicateEntries: [],
    possibleDuplicates: [],
    reconciledPeriodEntries: [],
    reconciledPeriodTotal: 0,
    skippedByReconciledPeriod: 0,
    warnings: capWarnings([
      ...savedWarnings,
      ...parsed.warnings,
      ...signWarnings,
      ...converted.warnings,
    ]),
    statement: parsed.statement
      ? {
          dueDate: isoDay(parsed.statement.dueDate),
          closingDate: isoDay(parsed.statement.closingDate),
          totalCents: parsed.statement.totalCents ?? null,
        }
      : null,
  }
  // Só movimentos ignorados (ex.: fatura com apenas o pagamento): nada a gravar.
  if (converted.entries.length === 0) return result

  // Antes de gravar, para o lote atual não se reconhecer.
  const repeated = await previousImportWarning(deps, ctx.userId, account.id, converted)
  if (repeated) result.warnings.unshift(repeated)

  const imported = await importEntries(deps, ctx, {
    source: converted.source,
    entries: converted.entries,
    dryRun,
    forceDuplicates: input.forceDuplicates,
    batch: { kind: parsed.kind, accountId: account.id, label: IMPORT_KIND_LABELS[parsed.kind] },
  })
  result.batchId = imported.batchId
  result.previousBatchId = imported.previousBatchId
  result.notice = imported.notice
  result.counts.new = imported.imported
  result.counts.duplicate = imported.duplicates
  result.counts.error += imported.issues.filter((issue) => !issue.warning).length
  for (const issue of imported.issues) {
    if (issue.warning) result.warnings.push({ code: issue.warning, message: issue.message })
  }
  result.counts.uncategorized = imported.uncategorized
  result.period = imported.period
  result.matchedPlanned = imported.matchedPlanned
  result.pendingMatches = imported.pendingMatches
  result.duplicateEntries = imported.duplicateEntries
  result.possibleDuplicates = imported.possibleDuplicates
  result.reconciledPeriodEntries = imported.reconciledPeriodEntries
  result.reconciledPeriodTotal = imported.reconciledPeriodTotal
  result.skippedByReconciledPeriod = imported.skippedByReconciledPeriod

  // Confirmado: guarda as colunas que o dono indicou. Falha aqui não desfaz a importação.
  const keepMapping = input.saveMapping !== false
  if (!dryRun && keepMapping && parsed.kind === 'CSV' && input.mapping && deps.mappings) {
    try {
      await saveCsvMapping(deps.mappings, ctx.userId, account.id, input.mapping, input.bytes)
    } catch (error) {
      console.error('[imports] mapeamento não salvo:', (error as Error).name)
    }
  }
  return result
}
