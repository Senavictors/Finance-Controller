/**
 * Contrato HTTP de `POST /api/imports`, visto pelo navegador. Declarado aqui de propósito: código
 * client não importa nada de `src/server/modules/imports`.
 */
export const IMPORT_KINDS = [
  'OFX',
  'CSV',
  'PDF_ITAU_EXTRATO',
  'PDF_ITAU_FATURA',
  'PDF_NUBANK_EXTRATO',
  'PDF_NUBANK_FATURA',
] as const

export type ImportKind = (typeof IMPORT_KINDS)[number]

export interface CsvMapping {
  delimiter: ';' | ',' | '\t'
  encoding: 'utf-8' | 'windows-1252'
  skipRows: number
  hasHeader: boolean
  dateColumn: number
  dateFormat: 'dd/MM/yyyy' | 'yyyy-MM-dd' | 'dd/MM/yy'
  descriptionColumn: number
  amountMode: 'SIGNED' | 'DEBIT_CREDIT' | 'ABS_WITH_TYPE'
  amountColumn?: number
  debitColumn?: number
  creditColumn?: number
  typeColumn?: number
  typeDebitValues?: string[]
  invertSign: boolean
  decimalSeparator: ',' | '.'
}

export interface ImportCounts {
  total: number
  new: number
  duplicate: number
  ignored: number
  error: number
  uncategorized: number
}

export interface ImportWarning {
  code: string
  message: string
}

export interface ImportDuplicate {
  externalId: string
  date: string
  /** Centavos, assinado. */
  amountCents: number
  description: string
  /** Reconhecido pelo conteúdo: o dono pode mandar gravar mesmo assim. */
  forceable: boolean
}

export interface ImportPossibleDuplicate extends ImportDuplicate {
  reason: 'SAME_AMOUNT' | 'DAY_SUM' | 'CARD_PAYMENT_NEAR_DATE' | 'TRANSFER_LEG_NEAR_DATE'
  /** O que já está gravado e motivou a suspeita. */
  existing: Array<{ transactionId: string; description: string; amountCents: number }>
}

export interface ImportTransfer {
  externalId: string
  from: { accountName: string; date: string }
  to: { accountName: string; date: string }
  /** Centavos, positivo. */
  amountCents: number
}

/** Lançamento já gravado que pode ser uma das pontas da transferência. */
export interface ImportExistingSide {
  transactionId: string
  accountId: string
  date: string
  description: string
  /** Está na conta da própria linha. */
  sameAccount: boolean
}

export interface ImportUnpairedTransfer {
  existing?: ImportExistingSide[]
  externalId: string
  date: string
  /** Centavos, assinado. */
  amountCents: number
  description: string
  /** `false`: ficou de fora; o dono escolhe a outra conta. */
  written: boolean
}

export interface ImportPossibleTransfer {
  existing?: ImportExistingSide[]
  /** A da linha do arquivo. */
  externalId: string
  from: { accountName: string; date: string; description: string }
  to: { accountName: string; date: string; description: string }
  outgoing: boolean
  written: boolean
  /** Centavos, assinado, da linha do arquivo. */
  amountSigned: number
}

export interface ImportCardPaymentLine {
  externalId: string
  date: string
  /** Centavos, assinado. */
  amountCents: number
  description: string
  card?: string
}

export interface ImportPeriodEntry {
  externalId: string
  date: string
  /** Centavos, assinado. */
  amountCents: number
  description: string
  account: string
  reconciledUntil: string
  /** Já existe: só entra se o dono também marcar em duplicados. */
  needsForce?: boolean
}

export interface ImportResult {
  dryRun: boolean
  kind: ImportKind
  batchId: string | null
  counts: ImportCounts
  period: { from: string; to: string } | null
  warnings: ImportWarning[]
  duplicateEntries: ImportDuplicate[]
  possibleDuplicates: ImportPossibleDuplicate[]
  /** Total antes do corte em 100. */
  possibleDuplicatesTotal?: number
  recognizedTransfers?: ImportTransfer[]
  unpairedTransfers?: ImportUnpairedTransfer[]
  possibleTransfers?: ImportPossibleTransfer[]
  recognizedCardPayments?: ImportCardPaymentLine[]
  /** Pagamentos de fatura que não serão gravados. */
  pendingCardPayments?: ImportCardPaymentLine[]
  /** Itens com data até a última conferência da conta. */
  reconciledPeriodEntries?: ImportPeriodEntry[]
  /** Total de itens do período (a lista vem cortada em 100). */
  reconciledPeriodTotal?: number
  /** Quantos ficaram de fora por falta de liberação. */
  skippedByReconciledPeriod?: number
  statement: {
    dueDate: string | null
    closingDate: string | null
    totalCents: number | null
  } | null
}

export interface CsvMappingRequest {
  headers: string[]
  sampleRows: string[][]
  suggestedMapping: CsvMapping | null
  /** Separador que o servidor detectou no arquivo, mesmo sem conseguir sugerir as colunas. */
  delimiter: CsvMapping['delimiter'] | null
  /** A primeira linha útil é cabeçalho? `false`: ela já é um lançamento e não pode ser pulada. */
  hasHeader: boolean
  /** Linhas de preâmbulo antes da primeira linha útil. */
  skipRows: number
}

export type ImportAccountType =
  | 'CHECKING'
  | 'SAVINGS'
  | 'WALLET'
  | 'INVESTMENT'
  | 'CREDIT_CARD'
  | 'BUSINESS'

/** O mínimo da conta que a tela precisa. */
export interface ImportAccountOption {
  id: string
  name: string
  type: ImportAccountType
  issuerKey: string | null
}

/** Linha do histórico, lida no servidor e entregue pronta à tela. */
export interface ImportHistoryEntry {
  id: string
  kind: ImportKind
  label: string | null
  accountName: string | null
  createdAt: string
  periodStart: string | null
  periodEnd: string | null
  totalRows: number
  newCount: number
  duplicateCount: number
  errorCount: number
  status: 'PENDING' | 'PROCESSED' | 'FAILED' | 'UNDONE'
}
