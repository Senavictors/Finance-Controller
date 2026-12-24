import { IMPORT_KINDS, type ImportKind, type ImportWarning } from './api-types'

export const MAX_FILE_BYTES = 4 * 1024 * 1024
export const FILE_TOO_LARGE_MESSAGE = 'Arquivo maior que 4 MB. Exporte um período menor.'
export const NETWORK_MESSAGE = 'Sem conexão. Tente de novo.'
export const GENERIC_MESSAGE = 'Não foi possível importar. Tente de novo.'
export const STRONG_WARNING_TITLE = 'Alguns lançamentos podem estar errados. Revise com atenção.'

/** Frases de reserva: a mensagem do servidor tem prioridade. */
export const ERROR_MESSAGES: Record<string, string> = {
  FILE_EMPTY: 'O arquivo está vazio. Escolha outro.',
  FILE_TOO_LARGE: FILE_TOO_LARGE_MESSAGE,
  FORMAT_NOT_RECOGNIZED: 'Não reconhecemos este formato. Use PDF, OFX ou CSV.',
  MAPPING_REQUIRED: 'Indique o que é cada coluna da planilha.',
  MAPPING_INVALID: 'As colunas escolhidas não funcionaram. Revise e tente de novo.',
  PDF_PASSWORD_REQUIRED: 'Este PDF tem senha. Digite-a para continuar.',
  PDF_PASSWORD_INVALID: 'Senha incorreta. Tente de novo.',
  PDF_NO_TEXT_LAYER:
    'Este PDF é uma imagem, sem texto para ler. Baixe o arquivo original no banco.',
  PDF_TOO_LARGE: 'O PDF tem páginas demais. Exporte um período menor.',
  PDF_UNREADABLE: 'Não conseguimos abrir este PDF. Baixe o arquivo de novo.',
  PDF_LAYOUT_UNRECOGNIZED: 'Não reconhecemos o layout deste PDF. Escolha o tipo do arquivo.',
  ACCOUNT_NOT_FOUND: 'Conta não encontrada. Escolha outra conta.',
  ACCOUNT_KIND_MISMATCH:
    'O arquivo não combina com a conta. Cartão recebe fatura; conta recebe extrato.',
  NO_ROWS: 'Não encontramos lançamentos neste arquivo.',
  IMPORT_TOO_LARGE: 'Lançamentos demais de uma vez. Exporte um período menor.',
  RATE_LIMITED: 'Muitas tentativas. Aguarde um instante e tente de novo.',
  UNAUTHORIZED: 'Sua sessão expirou. Entre de novo.',
  INTERNAL_ERROR: 'Algo deu errado do nosso lado. Tente de novo.',
  NETWORK: NETWORK_MESSAGE,
}

export function errorMessage(code: string, serverMessage?: string | null): string {
  return serverMessage?.trim() || ERROR_MESSAGES[code] || GENERIC_MESSAGE
}

export const KIND_LABELS: Record<ImportKind, string> = {
  OFX: 'Extrato OFX',
  CSV: 'Planilha CSV',
  PDF_ITAU_EXTRATO: 'Extrato Itaú (PDF)',
  PDF_ITAU_FATURA: 'Fatura Itaú (PDF)',
  PDF_NUBANK_EXTRATO: 'Extrato Nubank (PDF)',
  PDF_NUBANK_FATURA: 'Fatura Nubank (PDF)',
}

export function kindLabel(kind: string, fallback?: string | null): string {
  return (IMPORT_KINDS as readonly string[]).includes(kind)
    ? KIND_LABELS[kind as ImportKind]
    : fallback || 'Importação'
}

/** Aviso de reserva quando o servidor não manda texto. */
export const WARNING_MESSAGES: Record<string, string> = {
  ZERO_AMOUNT: 'Uma linha com valor zero foi ignorada.',
  ROW_ERROR: 'Uma linha tem erro e ficou de fora.',
  UNPARSED_LINE: 'Uma linha não foi entendida.',
  LOW_PARSE_CONFIDENCE: 'A leitura do arquivo teve baixa confiança.',
  BALANCE_MISMATCH: 'O saldo do arquivo não fecha com os lançamentos lidos.',
  TOTAL_MISMATCH: 'O total do arquivo não fecha com os lançamentos lidos.',
  DAY_TOTAL_MISMATCH: 'O total de um dia não fecha com os lançamentos lidos.',
  FUTURE_SECTION_IGNORED: 'Os lançamentos futuros foram ignorados.',
  NO_ROWS: 'Não encontramos lançamentos neste arquivo.',
  HINT_IGNORED: 'Uma indicação do arquivo foi ignorada.',
  LEDGER_BALANCE: 'O arquivo informa o saldo da conta.',
  NON_SPENDING_IGNORED: 'Linhas que não são gasto foram ignoradas.',
  UNCATEGORIZED: 'Há lançamentos sem categoria.',
  SIGN_INVERTED:
    'As compras vieram com valor positivo e foram tratadas como gasto. Se estiver errado, não importe.',
}

const PLURAL_MESSAGES: Record<string, (count: number) => string> = {
  ZERO_AMOUNT: (n) => `${n} linhas com valor zero foram ignoradas.`,
  ROW_ERROR: (n) => `${n} linhas têm erro e ficaram de fora.`,
  UNPARSED_LINE: (n) => `${n} linhas não foram entendidas.`,
  DAY_TOTAL_MISMATCH: (n) => `O total de ${n} dias não fecha com os lançamentos lidos.`,
}

/** A leitura de PDF segue o layout documentado e ainda não foi conferida com arquivos reais. */
export const PDF_EXPERIMENTAL_TITLE = 'Leitura de PDF é experimental'
export const PDF_EXPERIMENTAL_MESSAGE =
  'Confira os números com o documento antes de importar. Se algo não bater, exporte OFX ou CSV no banco: é o caminho recomendado.'

export function isPdfKind(kind: string): boolean {
  return kind.startsWith('PDF_')
}

export function isStrongWarning(code: string): boolean {
  return code === 'LOW_PARSE_CONFIDENCE' || code.endsWith('_MISMATCH')
}

export interface GroupedWarning {
  code: string
  count: number
  message: string
  strong: boolean
}

/** Um item por código, na ordem da primeira ocorrência; os alertas fortes vêm antes. */
export function groupWarnings(warnings: readonly ImportWarning[]): GroupedWarning[] {
  const groups = new Map<string, ImportWarning[]>()
  for (const warning of warnings) {
    const list = groups.get(warning.code)
    if (list) list.push(warning)
    else groups.set(warning.code, [warning])
  }
  const grouped = [...groups.entries()].map(([code, list]) => {
    const single = list[0].message || WARNING_MESSAGES[code] || 'O arquivo gerou um aviso.'
    const message =
      list.length === 1
        ? single
        : (PLURAL_MESSAGES[code]?.(list.length) ?? `${single} (${list.length} vezes)`)
    return { code, count: list.length, message, strong: isStrongWarning(code) }
  })
  return grouped.sort((a, b) => Number(b.strong) - Number(a.strong))
}

/** `null` quando o tamanho é aceito; senão, o código e a frase do erro. */
export function validateFileSize(size: number): { code: string; message: string } | null {
  if (size <= 0) return { code: 'FILE_EMPTY', message: ERROR_MESSAGES.FILE_EMPTY }
  if (size > MAX_FILE_BYTES) return { code: 'FILE_TOO_LARGE', message: FILE_TOO_LARGE_MESSAGE }
  return null
}

export function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`
  return `${(size / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`
}

export function fileTypeLabel(name: string): string {
  const extension = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]
  return extension ? extension.toUpperCase() : 'Arquivo'
}

/** `AAAA-MM-DD` → `DD/MM/AAAA`, sem passar por fuso. */
export function formatDay(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}
