/**
 * Lançamentos 100% sintéticos do ambiente de testadores (FC2-EX-25, RN-03). Puro: `today` entra
 * por parâmetro. Os `externalId` são estáveis (mês absoluto ou nome fixo), então reexecutar não
 * duplica: a importação ignora o que já entrou.
 */
import type { ImportEntryInput } from '../../src/server/modules/imports/domain/entries'

export const ACCOUNTS = {
  checking: 'Conta Sintética',
  wallet: 'Carteira Sintética',
  savings: 'Reserva Sintética com Nome Bem Longo para Testar o Layout',
  business: 'Conta PJ Exemplo',
  card: 'Cartão Exemplo',
  travelCard: 'Cartão Sintético Viagens',
} as const

export const LONG_CATEGORY = 'Categoria sintética de nome bem longo para testar telas'

/** Meses anteriores ao atual com histórico. */
export const HISTORY_MONTHS = 4

export const isoDay = (date: Date) => date.toISOString().slice(0, 10)

/** Dia `day` (limitado ao fim do mês) do mês `offset` em relação a `today`, ao meio-dia UTC. */
export function monthDay(today: Date, offset: number, day: number): Date {
  const year = today.getUTCFullYear()
  const month = today.getUTCMonth() + offset
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(day, last), 12))
}

export const addDays = (date: Date, days: number) => new Date(date.getTime() + days * 86_400_000)

/** Variação determinística em centavos, para os valores não se repetirem entre meses. */
function vary(key: string, base: number, spread: number): number {
  let hash = 0
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return base + (hash % (spread + 1))
}

type Template = {
  slot: string
  days: number[]
  description: string
  cents: number
  spread?: number
  account: keyof typeof ACCOUNTS
  category: string
  kind?: ImportEntryInput['kind']
  tags?: string[]
}

const t = (
  slot: string,
  days: number[],
  description: string,
  cents: number,
  spread: number,
  account: keyof typeof ACCOUNTS,
  category: string,
  kind?: ImportEntryInput['kind'],
  tags?: string[],
): Template => ({ slot, days, description, cents, spread, account, category, kind, tags })

const MONTHLY: Template[] = [
  t('salario', [6], 'Salário Sintético', 950_000, 0, 'checking', 'salario-clt', 'income'),
  t('pj', [5], 'Recebimento Sintético PJ', 310_000, 40_000, 'business', 'base-mensal', 'income'),
  t('aluguel', [8], 'Aluguel Sintético', 220_000, 0, 'checking', 'aluguel-financiamento'),
  t('condominio', [9], 'Condomínio Exemplo', 48_000, 0, 'checking', 'condominio'),
  t('energia', [12], 'Energia Exemplo', 16_000, 7_000, 'checking', 'energia'),
  t('agua', [14], 'Água Exemplo', 8_000, 2_500, 'checking', 'agua-esgoto'),
  t('internet', [15], 'Internet Exemplo', 12_990, 0, 'checking', 'internet-telefone'),
  t('streaming', [17], 'Streaming Exemplo', 5_590, 0, 'card', 'streaming'),
  t('musica', [3], 'Música Exemplo', 2_190, 0, 'card', 'musica-audio'),
  t('academia', [2], 'Academia Exemplo', 9_990, 0, 'card', 'terapia-bem-estar'),
  t('mercado', [2, 16], 'Mercado Exemplo', 24_000, 14_000, 'checking', 'supermercado'),
  t('mercado-cartao', [9, 23], 'Mercado Exemplo', 18_000, 12_000, 'card', 'supermercado'),
  t('restaurante', [4, 11, 18, 25], 'Restaurante Exemplo', 4_500, 6_000, 'card', 'restaurantes'),
  t('cafe', [7, 13, 21, 27], 'Café Exemplo', 1_200, 1_800, 'wallet', 'lanches-cafe'),
  t('delivery', [6, 19], 'Entrega Exemplo', 4_800, 3_000, 'travelCard', 'delivery'),
  t(
    'transporte',
    [1, 3, 5, 10, 15, 19, 22, 26],
    'Corrida Exemplo',
    1_400,
    2_200,
    'checking',
    'app-taxi',
  ),
  // Cartão de transporte da Hoje (FC2-EX-37): as corridas acima ficam a marcar; estas, marcadas.
  t(
    'transporte-trabalho',
    [1, 2, 4, 9, 12, 16],
    'Corrida Exemplo Trabalho',
    1_800,
    700,
    'checking',
    'app-taxi',
    undefined,
    ['trabalho'],
  ),
  t(
    'transporte-pessoal',
    [2, 18],
    'Corrida Exemplo Pessoal',
    1_500,
    900,
    'checking',
    'app-taxi',
    undefined,
    ['pessoal'],
  ),
  t('bilhete', [1, 21], 'Recarga de Bilhete Exemplo', 2_000, 0, 'checking', 'transporte'),
  t('farmacia', [10, 24], 'Farmácia Exemplo', 3_500, 6_000, 'checking', 'farmacia'),
  t('padaria', [2, 8, 14, 20, 28], 'Padaria Exemplo', 900, 1_600, 'wallet', 'hortifruti-padaria'),
  t('lazer', [20], 'Cinema Exemplo', 6_000, 5_000, 'card', 'cinema-shows'),
  t('roupas', [22], 'Loja de Roupas Exemplo', 15_000, 12_000, 'travelCard', 'roupas-calcados'),
  t('combustivel', [14], 'Posto Exemplo', 14_000, 8_000, 'travelCard', 'combustivel'),
]

export function buildEntries(today: Date): ImportEntryInput[] {
  const entries: ImportEntryInput[] = []

  for (let offset = -HISTORY_MONTHS; offset <= 0; offset += 1) {
    const month = isoDay(monthDay(today, offset, 1)).slice(0, 7)
    for (const item of MONTHLY) {
      for (const day of item.days) {
        const date = monthDay(today, offset, day)
        if (date > today) continue
        const externalId = `${month}:${item.slot}:${day}`
        entries.push({
          externalId,
          date: isoDay(date),
          amountCents: vary(externalId, item.cents, item.spread ?? 0),
          kind: item.kind ?? 'expense',
          account: ACCOUNTS[item.account],
          category: item.category,
          description: item.description,
          ...(item.tags ? { tags: item.tags } : {}),
        })
      }
    }
  }

  const one = (
    externalId: string,
    daysAgo: number,
    amountCents: number,
    account: keyof typeof ACCOUNTS,
    description: string,
    extra: Partial<ImportEntryInput> = {},
  ) =>
    entries.push({
      externalId,
      date: isoDay(addDays(today, -daysAgo)),
      amountCents,
      kind: 'expense',
      account: ACCOUNTS[account],
      description,
      ...extra,
    })

  // Sem categoria: caem no Inbox para revisão.
  one('pendencia:1', 1, 7_435, 'checking', 'Lançamento sintético sem categoria A')
  one('pendencia:2', 2, 12_900, 'card', 'Compra exemplo sem categoria B')
  one('pendencia:3', 3, 2_250, 'wallet', 'Gasto avulso sintético C')
  one('pendencia:4', 4, 48_990, 'travelCard', 'Loja Exemplo Online D')
  one('pendencia:5', 6, 31_000, 'checking', 'Serviço Exemplo E')
  one('pendencia:6', 9, 1_590, 'card', 'Item sintético F')
  one('pendencia:7', 12, 66_600, 'business', 'Despesa sintética da PJ G')
  one('pendencia:8', 5, 15_000, 'checking', 'Entrada sintética sem categoria H', {
    kind: 'income',
  })

  // Dois iguais no mesmo dia: suspeita de duplicado na revisão.
  for (const n of [1, 2]) {
    one(`duplicado:${n}`, 2, 8_890, 'checking', 'Cobrança Repetida Exemplo', {
      category: 'outros-despesas',
    })
  }
  one('aconfirmar:1', 0, 23_450, 'checking', 'Pagamento sintético a confirmar', {
    category: 'consultas-exames',
    status: 'PENDING',
  })

  // Estresse de layout: descrições longas e valor de seis dígitos em reais.
  one(
    'estresse:descricao-1',
    1,
    189_990,
    'card',
    'Compra sintética com descrição extremamente longa para verificar quebra de linha, reticências e alinhamento do valor em telas estreitas de celular',
    { category: LONG_CATEGORY },
  )
  one(
    'estresse:descricao-2',
    3,
    4_321,
    'checking',
    'PAGAMENTOSINTETICOSEMNENHUMESPACOPARAFORCARESTOUROHORIZONTALNALISTAEXEMPLOEXEMPLO',
    { category: LONG_CATEGORY },
  )
  one(
    'estresse:descricao-3',
    8,
    27_500,
    'wallet',
    'Contribuição exemplo para evento comunitário fictício de fim de ano com nome comprido',
    { category: 'doacoes' },
  )
  one('estresse:valor-grande', 20, 12_548_090, 'business', 'Venda sintética de equipamento', {
    kind: 'income',
    category: 'vendas-eventuais',
  })
  one('estorno:1', 4, 3_990, 'travelCard', 'Estorno Exemplo', {
    kind: 'refund',
    category: 'roupas-calcados',
  })

  return entries
}
