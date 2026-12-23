/**
 * Tabela de casos da task FC2-F2-01 (P-01 a P-98), com dados fictícios. Exportada para que a
 * FC2-F5-03 meça o fallback sobre o mesmo conjunto. Só o que está declarado é verificado.
 */
import type { AccountRef, Draft, DraftInstallments, ParseContext, WarningCode } from './types'

export const CASES_TODAY = '2026-10-05'

export const CASES_ACCOUNTS: AccountRef[] = [
  { id: 'nubank', name: 'Nubank', aliases: ['nu', 'nubank'], type: 'CHECKING' },
  { id: 'pj', name: 'Nubank PJ', aliases: ['pj', 'nubank pj'], type: 'BUSINESS' },
  { id: 'itau', name: 'Itaú', aliases: ['itau', 'itaú'], type: 'CHECKING' },
  { id: 'c6', name: 'C6 cartão', aliases: ['c6'], type: 'CREDIT_CARD' },
  { id: 'mp', name: 'Mercado Pago', aliases: ['mp', 'mercado pago'], type: 'CHECKING' },
  { id: 'carteira', name: 'Carteira', aliases: ['dinheiro', 'carteira'], type: 'WALLET' },
]

const SHARED_ALIAS_ACCOUNTS: AccountRef[] = [
  { id: 'a', name: 'Conta A', aliases: ['x'], type: 'CHECKING' },
  { id: 'b', name: 'Conta B', aliases: ['x'], type: 'CHECKING' },
]

export type QuickAddExpectation = Partial<
  Pick<
    Draft,
    | 'kind'
    | 'isRefund'
    | 'amountCents'
    | 'description'
    | 'account'
    | 'toAccount'
    | 'date'
    | 'dateSource'
    | 'tags'
    | 'confidence'
    | 'missing'
    | 'needsFallback'
  >
> & {
  installments?: DraftInstallments | null
  warnings?: WarningCode[]
  candidates?: string[]
  confidenceBelow?: number
}

export type QuickAddCase = {
  id: string
  input: string
  ctx?: Partial<ParseContext>
  expected: QuickAddExpectation
}

const text = (id: string) => ({ id, source: 'TEXT' as const })
const total = (count: number): DraftInstallments => ({
  count,
  mode: 'TOTAL',
  perInstallmentCents: null,
})

const TV_10X: QuickAddExpectation = {
  amountCents: 240000,
  installments: total(10),
  account: text('c6'),
  description: 'tv',
}
const PJ_TO_ITAU: QuickAddExpectation = {
  kind: 'TRANSFER',
  amountCents: 50000,
  account: text('pj'),
  toAccount: { id: 'itau' },
  description: '',
  missing: [],
}
const SALARY: QuickAddExpectation = {
  kind: 'INCOME',
  amountCents: 400000,
  account: text('pj'),
  description: 'salário',
}
const EMPTY: QuickAddExpectation = {
  confidence: 0,
  missing: ['amount', 'description', 'account'],
  needsFallback: true,
}
const IFOOD: QuickAddExpectation = {
  kind: 'EXPENSE',
  amountCents: 4290,
  description: 'ifood',
  account: text('nubank'),
  date: CASES_TODAY,
  dateSource: 'DEFAULT',
  missing: [],
}

export const QUICK_ADD_CASES: QuickAddCase[] = [
  { id: 'P-01', input: 'ifood 42,90 nubank', expected: IFOOD },
  { id: 'P-02', input: 'ifood 42.90 nubank', expected: { amountCents: 4290 } },
  {
    id: 'P-03',
    input: 'mercado 1.250,00 itau',
    expected: { amountCents: 125000, account: text('itau') },
  },
  { id: 'P-04', input: 'aluguel 2.400 itau', expected: { amountCents: 240000 } },
  { id: 'P-05', input: 'aluguel 2400 itau', expected: { amountCents: 240000 } },
  { id: 'P-06', input: 'café 8 nubank', expected: { amountCents: 800, description: 'café' } },
  { id: 'P-07', input: 'café 8,5 nubank', expected: { amountCents: 850 } },
  {
    id: 'P-08',
    input: 'R$ 42,90 ifood nubank',
    expected: { amountCents: 4290, description: 'ifood' },
  },
  {
    id: 'P-09',
    input: 'r$42,90 ifood',
    expected: { amountCents: 4290, account: null, missing: ['account'] },
  },
  { id: 'P-10', input: 'padaria 1.5 nu', expected: { amountCents: 150 } },
  { id: 'P-11', input: 'viagem 1.250.000,50 itau', expected: { amountCents: 125000050 } },
  {
    id: 'P-12',
    input: 'uber 18',
    expected: { amountCents: 1800, account: null, missing: ['account'], needsFallback: false },
  },
  {
    id: 'P-13',
    input: 'uber 18',
    ctx: { defaultAccountId: 'nubank' },
    expected: { account: { id: 'nubank', source: 'DEFAULT' }, missing: [] },
  },
  { id: 'P-14', input: 'uber', expected: { amountCents: null, missing: ['amount', 'account'] } },
  {
    id: 'P-15',
    input: 'uber 0 nubank',
    expected: { amountCents: null, warnings: ['ZERO_AMOUNT'] },
  },
  {
    id: 'P-16',
    input: '42,90',
    expected: { amountCents: 4290, missing: ['description', 'account'] },
  },
  {
    id: 'P-17',
    input: 'ifood 12,345 nubank',
    expected: { amountCents: null, warnings: ['AMBIGUOUS_AMOUNT'] },
  },
  {
    id: 'P-18',
    input: 'ifood 1.2500 nubank',
    expected: { amountCents: null, warnings: ['AMBIGUOUS_AMOUNT'] },
  },
  {
    id: 'P-19',
    input: 'ifood 42,90 e 10,00 nubank',
    expected: { amountCents: 4290, warnings: ['MULTIPLE_AMOUNTS'] },
  },
  {
    id: 'P-20',
    input: '42,90 ifood nubank',
    expected: { amountCents: 4290, description: 'ifood' },
  },
  { id: 'P-21', input: 'tv 2400 10x c6', expected: TV_10X },
  { id: 'P-22', input: 'tv 2400 em 10x c6', expected: TV_10X },
  { id: 'P-23', input: 'tv 2400 10 vezes c6', expected: TV_10X },
  { id: 'P-24', input: 'tv 2400 10X C6', expected: TV_10X },
  {
    id: 'P-25',
    input: 'tv 10x de 240 c6',
    expected: {
      amountCents: 240000,
      installments: { count: 10, mode: 'PER_INSTALLMENT', perInstallmentCents: 24000 },
    },
  },
  { id: 'P-26', input: 'tv 2400 1x c6', expected: { installments: null } },
  { id: 'P-27', input: 'tv 2400 12x', expected: { installments: total(12), account: null } },
  {
    id: 'P-28',
    input: 'tv 2400 49x c6',
    expected: { installments: null, warnings: ['INSTALLMENTS_OUT_OF_RANGE'] },
  },
  {
    id: 'P-29',
    input: 'geladeira 3.600,00 em 12x itau',
    expected: { amountCents: 360000, installments: total(12) },
  },
  {
    id: 'P-30',
    input: 'mouse 90 3 x c6',
    expected: { amountCents: 9000, installments: total(3) },
  },
  {
    id: 'P-31',
    input: 'uber 18 hoje nubank',
    expected: { date: CASES_TODAY, dateSource: 'TEXT' },
  },
  { id: 'P-32', input: 'uber 18 ontem', expected: { date: '2026-10-04' } },
  { id: 'P-33', input: 'uber 18 anteontem', expected: { date: '2026-10-03' } },
  { id: 'P-34', input: 'uber 18 03/10 nubank', expected: { date: '2026-10-03' } },
  { id: 'P-35', input: 'uber 18 3/10', expected: { date: '2026-10-03' } },
  { id: 'P-36', input: 'uber 18 15/09', expected: { date: '2026-09-15' } },
  { id: 'P-37', input: 'uber 18 15/09/2026', expected: { date: '2026-09-15' } },
  { id: 'P-38', input: 'uber 18 15/09/26', expected: { date: '2026-09-15' } },
  { id: 'P-39', input: 'uber 18 20/12', expected: { date: '2025-12-20' } },
  {
    id: 'P-40',
    input: 'uber 18 31/02',
    expected: { date: CASES_TODAY, dateSource: 'DEFAULT', warnings: ['INVALID_DATE'] },
  },
  { id: 'P-41', input: 'uber 18 sexta', expected: { date: '2026-10-02' } },
  { id: 'P-42', input: 'uber 18 segunda', expected: { date: '2026-09-28' } },
  { id: 'P-43', input: 'uber 18 terça-feira', expected: { date: '2026-09-29' } },
  { id: 'P-44', input: 'uber 18 sabado', expected: { date: '2026-10-03' } },
  { id: 'P-45', input: 'uber 18 dia 15', expected: { date: '2026-09-15' } },
  { id: 'P-46', input: 'uber 18 dia 5', expected: { date: '2026-10-05' } },
  { id: 'P-47', input: 'uber 18 dia 31', expected: { date: '2026-08-31' } },
  {
    id: 'P-48',
    input: 'uber 18 amanhã',
    expected: { date: '2026-10-06', warnings: ['DATE_IN_FUTURE'] },
  },
  {
    id: 'P-49',
    input: 'sextou 30 nubank',
    expected: { description: 'sextou', date: CASES_TODAY, dateSource: 'DEFAULT' },
  },
  { id: 'P-50', input: 'mercado 150 pj', expected: { account: text('pj') } },
  {
    id: 'P-51',
    input: 'mercado 150 nubank pj',
    expected: { account: text('pj'), description: 'mercado' },
  },
  { id: 'P-52', input: 'mercado 150 nubank', expected: { account: text('nubank') } },
  { id: 'P-53', input: 'mercado 150 Itaú', expected: { account: text('itau') } },
  {
    id: 'P-54',
    input: 'mercado 150 xpto',
    expected: { account: null, description: 'mercado xpto', missing: ['account'] },
  },
  {
    id: 'P-55',
    input: 'mercado pago 150',
    expected: { account: text('mp'), description: '', missing: ['description'] },
  },
  {
    id: 'P-56',
    input: 'nu 20 lanche',
    expected: { account: text('nubank'), description: 'lanche' },
  },
  {
    id: 'P-57',
    input: 'nuvem 20 nubank',
    expected: { account: text('nubank'), description: 'nuvem' },
  },
  {
    id: 'P-58',
    input: 'padaria 10 x',
    ctx: { accounts: SHARED_ALIAS_ACCOUNTS },
    expected: { account: null, warnings: ['AMBIGUOUS_ACCOUNT'], candidates: ['a', 'b'] },
  },
  { id: 'P-59', input: 'almoço 35 dinheiro', expected: { account: text('carteira') } },
  { id: 'P-60', input: 'transf 500 pj → itau', expected: PJ_TO_ITAU },
  { id: 'P-61', input: 'transf 500 pj -> itau', expected: PJ_TO_ITAU },
  { id: 'P-62', input: 'transf 500 de pj pra itau', expected: PJ_TO_ITAU },
  { id: 'P-63', input: 'transf 500 pj para itau', expected: PJ_TO_ITAU },
  {
    id: 'P-64',
    input: 'transferi 1.000 nubank pra pj',
    expected: {
      kind: 'TRANSFER',
      amountCents: 100000,
      account: text('nubank'),
      toAccount: { id: 'pj' },
    },
  },
  {
    id: 'P-65',
    input: 'transf 500 itau',
    expected: { kind: 'TRANSFER', missing: ['toAccount'] },
  },
  {
    id: 'P-66',
    input: 'transf 500 pj → pj',
    expected: { toAccount: null, warnings: ['SAME_ACCOUNT'], missing: ['toAccount'] },
  },
  {
    id: 'P-67',
    input: 'pix 200 pj pra itau',
    expected: { kind: 'TRANSFER', amountCents: 20000 },
  },
  {
    id: 'P-68',
    input: 'pix 200 aluguel nubank',
    expected: { kind: 'EXPENSE', description: 'pix aluguel', account: text('nubank') },
  },
  {
    id: 'P-69',
    input: 'mercado pra casa 100 nubank',
    expected: { kind: 'EXPENSE', description: 'mercado pra casa' },
  },
  {
    id: 'P-70',
    input: 'transf 500 pj → itau 05/10',
    expected: { kind: 'TRANSFER', date: CASES_TODAY, dateSource: 'TEXT' },
  },
  { id: 'P-71', input: 'salário 4000 pj', expected: SALARY },
  { id: 'P-72', input: 'salario 4000 pj', expected: { ...SALARY, description: 'salario' } },
  {
    id: 'P-73',
    input: 'recebi 300 freela nubank',
    expected: { kind: 'INCOME', amountCents: 30000, description: 'freela' },
  },
  { id: 'P-74', input: 'reembolso 80 nubank', expected: { kind: 'INCOME', amountCents: 8000 } },
  { id: 'P-75', input: '+500 freela nubank', expected: { kind: 'INCOME', amountCents: 50000 } },
  { id: 'P-76', input: 'rendimento 12,34 nubank', expected: { kind: 'INCOME', amountCents: 1234 } },
  {
    id: 'P-77',
    input: 'entrada 1000 itau',
    expected: { kind: 'INCOME', amountCents: 100000, description: 'entrada' },
  },
  {
    id: 'P-78',
    input: 'pix recebido 100 nubank',
    expected: { kind: 'INCOME', amountCents: 10000, description: 'pix' },
  },
  {
    id: 'P-79',
    input: 'gastei 50 mercado nubank',
    expected: { kind: 'EXPENSE', amountCents: 5000, description: 'mercado' },
  },
  {
    id: 'P-80',
    input: 'paguei 120 luz itau',
    expected: { kind: 'EXPENSE', amountCents: 12000, description: 'luz' },
  },
  {
    id: 'P-81',
    input: 'estorno 89 amazon',
    expected: {
      kind: 'INCOME',
      isRefund: true,
      amountCents: 8900,
      description: 'amazon',
      account: null,
    },
  },
  {
    id: 'P-82',
    input: 'estorno 89 amazon c6',
    expected: {
      kind: 'INCOME',
      isRefund: true,
      amountCents: 8900,
      description: 'amazon',
      account: text('c6'),
    },
  },
  {
    id: 'P-83',
    input: 'devolucao 45 shopee c6',
    expected: { kind: 'INCOME', isRefund: true, amountCents: 4500 },
  },
  {
    id: 'P-84',
    input: 'estorno',
    expected: { amountCents: null, missing: ['amount', 'description', 'account'] },
  },
  { id: 'P-85', input: 'ifood 42,90 nubank #trabalho', expected: { tags: ['trabalho'] } },
  {
    id: 'P-86',
    input: 'ifood 42,90 #lazer #amigos nubank',
    expected: { tags: ['lazer', 'amigos'] },
  },
  { id: 'P-87', input: 'ifood #Viagem-2026 42,90', expected: { tags: ['viagem-2026'] } },
  { id: 'P-88', input: 'ifood 42,90 #', expected: { tags: [] } },
  { id: 'P-89', input: 'ifood#x 42', expected: { tags: [], description: 'ifood#x' } },
  { id: 'P-90', input: '', expected: EMPTY },
  { id: 'P-91', input: '   ', expected: EMPTY },
  { id: 'P-92', input: '  ifood   42,90   nubank  ', expected: IFOOD },
  {
    id: 'P-93',
    input: 'IFOOD 42,90 NUBANK',
    expected: { description: 'IFOOD', account: text('nubank') },
  },
  { id: 'P-94', input: 'açaí 15 nubank', expected: { description: 'açaí' } },
  {
    id: 'P-95',
    input: 'uber 18 nubank\n',
    expected: { description: 'uber', amountCents: 1800, account: text('nubank'), missing: [] },
  },
  { id: 'P-96', input: 'ifood 42,90 nubank', expected: { confidence: 1, needsFallback: false } },
  { id: 'P-97', input: 'uber 18', expected: { confidence: 0.75, needsFallback: false } },
  { id: 'P-98', input: 'uber', expected: { confidenceBelow: 0.6, needsFallback: true } },
]
