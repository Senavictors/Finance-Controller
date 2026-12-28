import { describe, expect, it, vi } from 'vitest'

import type { PrismaClient } from '@/generated/prisma/client'
import type { LedgerTxn } from '@/server/modules/ledger'

import type { RecurrenceTxn } from '../domain/recurrence-data'
import { isRealMovement } from '../domain/series-health'
import {
  createPrismaDismissalRepository,
  DISMISSED_SUGGESTIONS_KEY,
} from '../infra/prisma-dismissal-repository'
import { dismissSuggestion, listDismissedSuggestions, undoDismissal } from './dismiss-suggestion'
import { toRecurrenceSeries } from './insight-ports'
import {
  loanInstallment,
  makeDeps,
  monthly,
  series,
  TODAY,
  txn,
  type World,
} from './insight-test-helpers'
import { recurrenceHealth } from './recurrence-health'
import { recurrenceInsights } from './recurrence-insights'
import { recurrenceOverview } from './recurrence-overview'
import { isAwaitingRealCharge } from './shared'
import { suggestRecurrences } from './suggest-recurrences'

const noon = (iso: string) => new Date(`${iso}T12:00:00.000Z`)
const suggest = (world: Partial<World>) => suggestRecurrences('u', makeDeps(world).deps)

const installment = (date: string, number: number, over: Partial<RecurrenceTxn> = {}) =>
  txn(date, 12_000, `SINTETICO Loja (${number}/3)`, {
    accountId: 'cartao',
    status: date > TODAY ? 'PLANNED' : 'PENDING',
    importHash: null,
    installment: { purchaseId: 'compra', number, count: 3, description: 'SINTETICO Loja' },
    ...over,
  })

describe('sem repetir', () => {
  it('nome diferente, mesma conta, valor e dia vai para jaCadastradas', async () => {
    const result = await suggest({
      txns: monthly(),
      series: [series({ id: 's1', name: 'Outro nome qualquer', amount: -3200 })],
    })
    expect(result.sugestoes).toEqual([])
    expect(result.jaCadastradas[0]!.casouCom).toEqual({
      motivo: 'serie',
      id: 's1',
      nome: 'Outro nome qualquer',
    })
    expect(result.jaCadastradas[0]!.conta).toBe('Sintetico conta')
  })

  it('série inativa, de outra conta, valor ou dia distantes não cobre', async () => {
    const result = await suggest({
      txns: monthly(),
      series: [
        series({ id: 'a', isActive: false }),
        series({ id: 'b', accountId: 'cartao' }),
        series({ id: 'c', amount: -5000 }),
        series({ id: 'd', rrule: 'FREQ=MONTHLY;BYMONTHDAY=20' }),
      ],
    })
    expect(result.sugestoes).toHaveLength(1)
    expect(result.jaCadastradas).toEqual([])
  })

  it('um cadastro cobre uma sugestão só', async () => {
    const result = await suggest({
      txns: [...monthly(3000, 'SINTETICO Alfa'), ...monthly(3000, 'SINTETICO Beta')],
      series: [series({ id: 's1' })],
    })
    expect([result.sugestoes.length, result.jaCadastradas.length]).toEqual([1, 1])
  })

  it.each([
    [
      'divida',
      { loanInstallments: [loanInstallment({ amountCents: 3000, dueDate: '2026-12-10' })] },
    ],
    [
      'previsto',
      {
        extra: [
          txn('2027-01-11', 3000, 'SINTETICO previsto', { status: 'PLANNED', importHash: null }),
        ],
      },
    ],
    [
      'parcela-de-cartao',
      {
        extra: [
          txn('2027-01-10', 3000, 'SINTETICO parcela', {
            status: 'PLANNED',
            installment: { purchaseId: 'p', number: 2, count: 3, description: 'SINTETICO p' },
          }),
        ],
      },
    ],
  ])('casa com %s', async (motivo, world) => {
    const { extra = [], ...rest } = world as Partial<World> & { extra?: RecurrenceTxn[] }
    const result = await suggest({ ...rest, txns: [...monthly(), ...extra] })
    expect(result.sugestoes).toEqual([])
    expect(result.jaCadastradas[0]!.casouCom.motivo).toBe(motivo)
  })

  it('vínculo gravado na cobrança vale mesmo com valor cadastrado diferente', async () => {
    const result = await suggest({
      txns: monthly(3000, undefined, { seriesId: 's1' }),
      series: [series({ id: 's1', amount: -9999 })],
    })
    expect(result.jaCadastradas[0]!.casouCom.id).toBe('s1')
  })
})

describe('dispensa', () => {
  it('não volta, a chave continua com ocorrência nova e desfazer traz de volta', async () => {
    const { deps, state } = makeDeps({ txns: monthly() })
    const [first] = (await suggestRecurrences('u', deps)).sugestoes
    await dismissSuggestion('u', { chave: first!.chave }, deps)
    state.txns.push(txn('2026-12-10', 3100))

    const after = await suggestRecurrences('u', deps)
    expect(after.sugestoes).toEqual([])
    expect(after.dispensadas).toBe(1)
    const [listed] = await listDismissedSuggestions('u', deps)
    expect(listed).toMatchObject({ chave: first!.chave, sugestao: { chave: first!.chave } })
    expect(JSON.stringify(state.dismissals)).not.toMatch(/sintetico|3000/i)

    await expect(undoDismissal('u', { chave: first!.chave }, deps)).resolves.toEqual({
      removed: true,
    })
    await expect(undoDismissal('u', { chave: first!.chave }, deps)).resolves.toEqual({
      removed: false,
    })
    expect((await suggestRecurrences('u', deps)).sugestoes).toHaveLength(1)
  })

  it('repetir não duplica e chave desconhecida é recusada', async () => {
    const { deps, state } = makeDeps({ txns: monthly() })
    const [first] = (await suggestRecurrences('u', deps)).sugestoes
    const a = await dismissSuggestion('u', { chave: first!.chave }, deps)
    const b = await dismissSuggestion('u', { chave: first!.chave }, deps)
    expect(b).toEqual(a)
    expect(state.dismissals).toHaveLength(1)
    await expect(dismissSuggestion('u', { chave: 'nada' }, deps)).rejects.toMatchObject({
      code: 'RECURRING_SUGGESTION_NOT_FOUND',
    })
  })

  it('o repositório grava uma linha por dispensa, só hashes e data', async () => {
    type Row = { key: string; scope: string; value: unknown }
    const rows = new Map<string, Row>()
    const db = {
      memory: {
        findMany: async ({ where }: { where: { key: { startsWith: string } } }) =>
          [...rows.values()].filter((r) => r.key.startsWith(where.key.startsWith)),
        findUnique: async ({ where }: { where: { userId_key: { key: string } } }) =>
          rows.get(where.userId_key.key) ?? null,
        create: async ({ data }: { data: Row }) => {
          if (rows.has(data.key)) throw Object.assign(new Error('unique'), { code: 'P2002' })
          rows.set(data.key, data)
        },
        deleteMany: async ({ where }: { where: { key: string } }) => ({
          count: rows.delete(where.key) ? 1 : 0,
        }),
      },
    } as unknown as PrismaClient
    const repo = createPrismaDismissalRepository(db)
    expect(await repo.list('u')).toEqual([])
    const item = { chave: 'k', chaves: ['k'], dismissedAt: '2026-12-20T12:00:00.000Z' }
    await repo.add('u', { ...item, extra: 'nao grava' } as typeof item)
    await repo.add('u', { ...item, chave: 'l' })
    const row = rows.get(`${DISMISSED_SUGGESTIONS_KEY}:k`)!
    expect(row).toMatchObject({ scope: 'system' })
    expect(row.value).toEqual(item)
    // Repetir devolve o que já estava gravado.
    expect(await repo.add('u', { ...item, dismissedAt: 'depois' })).toEqual(item)
    expect(await repo.list('u')).toHaveLength(2)
    expect(await repo.remove('u', 'k')).toBe(true)
    expect(await repo.remove('u', 'k')).toBe(false)
    expect(await repo.list('u')).toEqual([{ ...item, chave: 'l' }])
  })
})

describe('dispensa vale só para a própria sugestão', () => {
  const on = (day: string, cents: number) =>
    ['09', '10', '11'].map((month) => txn(`2026-${month}-${day}`, cents))
  const list = async (deps: ReturnType<typeof makeDeps>['deps']) =>
    (await suggestRecurrences('u', deps)).sugestoes

  it('faixas com valor típico no mesmo degrau têm chaves e impressões disjuntas', async () => {
    const { deps } = makeDeps({
      txns: [
        txn('2026-09-10', 3200),
        txn('2026-10-10', 3600),
        txn('2026-11-10', 3600),
        ...on('20', 3700),
      ],
    })
    const [a, b] = await list(deps)
    expect(a!.chave).not.toBe(b!.chave)
    expect(a!.chaves.filter((key) => b!.chaves.includes(key))).toEqual([])
  })

  it('a chave não muda com ocorrência nova de outro valor dentro da faixa', async () => {
    const { deps, state } = makeDeps({ txns: monthly() })
    const [before] = await list(deps)
    state.txns.push(txn('2026-12-10', 3400))
    const [after] = await list(deps)
    expect(after!.chave).toBe(before!.chave)
  })

  it('continua dispensada quando o estabelecimento é vinculado depois', async () => {
    const { deps, state } = makeDeps({ txns: monthly() })
    const [first] = await list(deps)
    await dismissSuggestion('u', { chave: first!.chave }, deps)
    state.txns = state.txns.map((t) => ({ ...t, merchantId: 'm1' }))
    expect(await list(deps)).toEqual([])
    const [listed] = await listDismissedSuggestions('u', deps)
    expect(listed!.sugestao!.estabelecimentoId).toBe('m1')
  })

  it('duas assinaturas no favorecido seguem sugeridas; a terceira cobrança é consumo', async () => {
    const two = [...on('05', 3000), ...on('20', 9000)]
    expect(await list(makeDeps({ txns: two }).deps)).toHaveLength(2)
    expect(await list(makeDeps({ txns: [...two, ...on('12', 20_000)] }).deps)).toEqual([])
  })
})

describe('leitura única', () => {
  it('devolve o mesmo que os casos de uso, lendo cada dado uma vez', async () => {
    const env = makeDeps({
      txns: [...monthly(), ...monthly(9000, 'SINTETICO Beta')],
      series: [series({ id: 's1', amount: -9000 })],
    })
    const [first] = (await suggestRecurrences('u', env.deps)).sugestoes
    await dismissSuggestion('u', { chave: first!.chave }, env.deps)
    const expected = {
      overview: await recurrenceOverview('u', env.deps),
      health: await recurrenceHealth('u', env.deps),
      suggestions: await suggestRecurrences('u', env.deps),
      dismissed: await listDismissedSuggestions('u', env.deps),
    }
    const spies = [
      vi.spyOn(env.deps.reader, 'listTransactions'),
      vi.spyOn(env.deps.series, 'listSeries'),
      vi.spyOn(env.deps.reader, 'listAccounts'),
      vi.spyOn(env.deps.dismissals, 'list'),
    ]
    expect(await recurrenceInsights('u', env.deps)).toEqual(expected)
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1)
  })
})

describe('extrato, fatura e empréstimo', () => {
  const overview = (world: Partial<World>) => recurrenceOverview('u', makeDeps(world).deps)

  it.each([
    ['OPEN_FINANCE', null, 'parou'],
    ['MANUAL', 'hash-casado', 'parou'],
    ['BOT', 'alias:pedido', 'sem-dados'],
    ['QUICKADD', null, 'sem-dados'],
  ])('origem %s com importHash %s: %s', async (source, importHash, situacao) => {
    const { deps } = makeDeps({
      txns: [txn('2026-12-19', 111, 'SINTETICO outro', { source, importHash })],
      series: [series({ id: 's1' })],
    })
    expect((await recurrenceHealth('u', deps)).recorrencias[0]!.situacao).toBe(situacao)
  })

  it('série com lançamento CARD_PAYMENT é fatura mesmo sem palavra no nome', async () => {
    const result = await overview({
      series: [series({ id: 'f', kind: 'BILL', name: 'SINTETICO Banco', amount: -12_000 })],
      txns: [
        txn('2026-11-10', 12_000, 'SINTETICO quitacao', {
          kind: 'CARD_PAYMENT',
          counterpartAccountId: 'cartao',
          seriesId: 'f',
        }),
      ],
    })
    expect(result.fixas.itens).toEqual([])
  })

  it.each([
    ['Fatura de energia SINTETICO', 'conta'],
    ['Seguro do cartao SINTETICO', 'cartao'],
  ])('%s continua nas fixas', async (name, accountId) => {
    const result = await overview({ series: [series({ id: 'f', kind: 'BILL', name, accountId })] })
    expect(result.fixas.totalCents).toBe(3000)
  })

  it('empréstimo em atraso com encargos conta uma vez; valor distante conta à parte', async () => {
    const loanSeries = (amount: number) =>
      series({ id: 'l', kind: 'LOAN_INSTALLMENT', amount, rrule: 'FREQ=MONTHLY;BYMONTHDAY=13' })
    const late = await overview({
      loanInstallments: [loanInstallment()],
      obligations: [{ loanId: 'emp', number: 1, amountDueNow: 62_000 } as never],
      series: [loanSeries(-50_000)],
    })
    expect(late.emprestimos.totalCents).toBe(62_000)
    const other = await overview({
      loanInstallments: [loanInstallment()],
      series: [loanSeries(-20_000)],
    })
    expect(other.emprestimos.totalCents).toBe(70_000)
  })

  it('parcelas restantes não contam a já lançada antes do ciclo', async () => {
    const dates = ['2026-12-02', '2027-01-02', '2027-02-02', '2027-03-02']
    const env = makeDeps({
      txns: dates.map((date, i) =>
        installment(date, i + 1, {
          installment: { purchaseId: 'c4', number: i + 1, count: 4, description: 'SINTETICO c4' },
        }),
      ),
    })
    // Ciclo que começa depois da primeira parcela, no mesmo mês civil.
    env.deps.resolveCycle = async () => ({ start: '2026-12-05', end: '2027-01-04' })
    const result = await recurrenceOverview('u', env.deps)
    expect(result.terminos).toMatchObject([{ parcelasRestantes: 3, mesFinal: '2027-03' }])
  })

  it('empréstimo: só as parcelas não pagas', async () => {
    const result = await overview({
      loanInstallments: [
        loanInstallment({ number: 1, status: 'PAID', dueDate: '2026-12-02' }),
        loanInstallment({ number: 2, dueDate: '2027-01-02' }),
        loanInstallment({ number: 3, dueDate: '2027-02-02' }),
      ],
    })
    expect(result.terminos).toMatchObject([{ parcelasRestantes: 2, mesFinal: '2027-02' }])
  })
})

describe('parou, sem dados e mudou de valor', () => {
  const health = async (world: Partial<World>) =>
    (await recurrenceHealth('u', makeDeps(world).deps)).recorrencias[0]!
  const linked = (date: string, cents = 3000) =>
    txn(date, cents, 'SINTETICO Stream', { seriesId: 's1', occurrenceKey: `s1:${date}` })
  const other = (date: string) => txn(date, 111, 'SINTETICO outra coisa')

  it('em dia', async () => {
    const item = await health({ series: [series({ id: 's1' })], txns: [linked('2026-12-10')] })
    expect(item).toMatchObject({ situacao: 'em-dia', dataPrevista: '2026-12-10', mudanca: null })
  })

  it('parou só quando o extrato já passou da data mais a tolerância', async () => {
    const base = [linked('2026-11-10')]
    const world = (last: string) => ({
      series: [series({ id: 's1' })],
      txns: [...base, other(last)],
    })
    expect((await health(world('2026-12-12'))).situacao).toBe('sem-dados')
    expect((await health(world('2026-12-13'))).situacao).toBe('parou')
  })

  it('antes de vencer a tolerância avalia a ocorrência anterior', async () => {
    const item = await health({
      series: [series({ id: 's1', rrule: 'FREQ=MONTHLY;BYMONTHDAY=18' })],
      txns: [linked('2026-11-18')],
    })
    expect(item).toMatchObject({ situacao: 'em-dia', dataPrevista: '2026-11-18' })
  })

  it('previsto confirmado sozinho não conta como cobrança', async () => {
    const auto = { ...linked('2026-12-10'), source: 'RECURRING', importHash: null }
    const item = await health({
      series: [series({ id: 's1', autoConfirm: true })],
      txns: [auto, other('2026-12-18')],
    })
    expect(item.situacao).toBe('parou')
  })

  it('cobrança sem vínculo com o mesmo valor e dia conta como paga', async () => {
    const item = await health({
      series: [series({ id: 's1' })],
      txns: [txn('2026-12-11', 3000, 'SINTETICO nome do banco')],
    })
    expect(item.situacao).toBe('em-dia')
  })

  it('mudou de valor mostra o antigo e o novo, sem alterar a série', async () => {
    const world = {
      series: [series({ id: 's1' })],
      txns: [linked('2026-11-10'), txn('2026-12-10', 3900, 'SINTETICO Stream')],
    }
    const item = await health(world)
    expect(item).toMatchObject({
      situacao: 'mudou-de-valor',
      mudanca: { antigoCents: 3000, novoCents: 3900 },
    })
    expect(world.series[0]!.amount).toBe(-3000)
  })

  it('anual segue o ciclo anual', async () => {
    const annual = series({
      id: 's1',
      rrule: 'FREQ=YEARLY',
      dtstart: noon('2025-03-10'),
    })
    const paid = await health({
      series: [annual],
      txns: [linked('2026-03-10'), other('2026-12-18')],
    })
    expect(paid).toMatchObject({ situacao: 'em-dia', periodicidade: 'anual' })
    const missed = await health({
      series: [annual],
      txns: [linked('2025-03-10'), other('2026-12-18')],
    })
    expect(missed).toMatchObject({ situacao: 'parou', dataPrevista: '2026-03-10' })
  })

  it('o critério de movimento real acompanha isAwaitingRealCharge', () => {
    const auto = series({ id: 's1', autoConfirm: true })
    const manual = series({ id: 's2' })
    for (const record of [auto, manual]) {
      for (const status of ['PENDING', 'CLEARED', 'RECONCILED'] as const) {
        for (const statementId of [null, 'f']) {
          for (const userLocked of [{}, { amount: true }, { categoryId: true }]) {
            const row = txn('2026-12-10', 3000, 'SINTETICO', {
              seriesId: record.id,
              occurrenceKey: `${record.id}:2026-12-10`,
              source: 'RECURRING',
              importHash: null,
              status,
              statementId,
              userLocked: userLocked as Record<string, boolean>,
            })
            const real = isRealMovement(row, new Map([[record.id, toRecurrenceSeries(record)]]))
            expect(real).toBe(!isAwaitingRealCharge(row as unknown as LedgerTxn, record))
          }
        }
      }
    }
  })
})

describe('resumo do ciclo e peso por mês', () => {
  const planned = (date: string, cents: number, over: Partial<RecurrenceTxn>) =>
    txn(date, cents, 'SINTETICO previsto', {
      status: 'PLANNED',
      source: 'RECURRING',
      importHash: null,
      ...over,
    })

  function world(): Partial<World> {
    return {
      series: [
        // Assinatura cobrada no cartão.
        series({ id: 'card', accountId: 'cartao', amount: -4000 }),
        series({
          id: 'anual',
          kind: 'BILL',
          amount: -60_000,
          rrule: 'FREQ=YEARLY',
          dtstart: noon('2026-03-05'),
        }),
        series({ id: 'fatura', kind: 'BILL', name: 'Pagamento de fatura', amount: -90_000 }),
        series({ id: 'renda', kind: 'INCOME', amount: 500_000 }),
        series({ id: 'rep', kind: 'TRANSFER', toAccountId: 'terceiro', amount: -7000 }),
        series({ id: 'poup', kind: 'TRANSFER', toAccountId: 'reserva', amount: -8000 }),
      ],
      txns: [
        txn('2026-12-10', 4000, 'SINTETICO Stream', {
          accountId: 'cartao',
          status: 'PENDING',
          seriesId: 'card',
          occurrenceKey: 'card:2026-12-10',
          statementId: 'fat',
        }),
        installment('2026-11-15', 1),
        installment('2026-12-15', 2, { statementId: 'fat' }),
        installment('2027-01-15', 3),
        txn('2026-12-05', 90_000, 'SINTETICO quitacao', {
          kind: 'CARD_PAYMENT',
          counterpartAccountId: 'cartao',
          seriesId: 'fatura',
        }),
        planned('2026-12-28', 2500, { kind: 'TRANSFER', counterpartAccountId: 'terceiro' }),
        planned('2026-12-28', 1000, { kind: 'TRANSFER', counterpartAccountId: 'meta' }),
        planned('2026-12-28', 900, { kind: 'TRANSFER', counterpartAccountId: 'cartao' }),
        // Avulso já confirmado: mesmo caminho e valor de um previsto em aberto.
        txn('2026-12-02', 2500, 'SINTETICO pago', {
          kind: 'TRANSFER',
          counterpartAccountId: 'terceiro',
        }),
        // Transferência própria qualquer: não é repasse.
        txn('2026-12-03', 33_333, 'SINTETICO movimento', {
          kind: 'TRANSFER',
          counterpartAccountId: 'terceiro',
        }),
      ],
      statements: [{ id: 'fat', dueDate: '2027-01-05', totalCents: 16_000, paidCents: 0 }],
      loanInstallments: [
        loanInstallment({ number: 1, status: 'PAID', dueDate: '2026-12-15' }),
        loanInstallment({ number: 2, dueDate: '2027-01-15' }),
        loanInstallment({ number: 3, dueDate: '2027-02-15', amountCents: 50_010 }),
      ],
    }
  }

  const overview = () => recurrenceOverview('u', makeDeps(world()).deps)

  it('totais sem fatura, sem renda, com repasses fora', async () => {
    const result = await overview()
    expect(result.ciclo).toEqual({ inicio: '2026-12-01', fim: '2026-12-31' })
    expect(result.fixas.itens.map((i) => [i.serieId, i.valorCents])).toEqual([['card', 4000]])
    expect(result.parcelasDeCartao.totalCents).toBe(12_000)
    expect(result.emprestimos).toMatchObject({ totalCents: 50_000, pagoCents: 50_000 })
    expect(result.totalDeGastos).toEqual({
      totalCents: 66_000,
      pagoCents: 50_000,
      faltaCents: 16_000,
    })
    expect(result.oQueFaltaPagarCents).toBe(16_000)
    expect(result.repasses.itens.map((i) => [i.valorCents, i.situacao])).toEqual([
      [2500, 'paga'],
      [7000, 'atrasada'],
      [2500, 'prevista'],
    ])
    expect(result.sugestoesCount).toBe(0)
  })

  it('assinatura no cartão conta uma vez e só é paga com a fatura quitada', async () => {
    const data = world()
    expect((await overview()).fixas.itens[0]!.situacao).toBe('prevista')
    data.statements![0]!.paidCents = 16_000
    const paid = await recurrenceOverview('u', makeDeps(data).deps)
    expect(paid.fixas.itens).toMatchObject([{ situacao: 'paga', conta: 'Sintetico cartao' }])
    expect(paid.parcelasDeCartao.itens[0]!.parcela).toEqual({
      numero: 2,
      total: 3,
      mesFinal: '2027-01',
    })
  })

  it('peso por mês: anual só no mês dela e término com o valor liberado', async () => {
    const result = await overview()
    expect(result.pesoPorMes).toHaveLength(12)
    expect(result.pesoPorMes[0]).toEqual({
      mes: '2026-12',
      fixasCents: 4000,
      parcelasCents: 12_000,
      emprestimosCents: 50_000,
      totalCents: 66_000,
    })
    const annualMonths = result.pesoPorMes.filter((m) => m.fixasCents > 4000).map((m) => m.mes)
    expect(annualMonths).toEqual(['2027-03'])
    expect(result.pesoPorMes[1]!.parcelasCents).toBe(12_000)
    expect(result.pesoPorMes[2]!.parcelasCents).toBe(0)
    expect(result.terminos).toEqual([
      {
        tipo: 'parcela',
        id: 'compra',
        nome: 'SINTETICO Loja',
        mesFinal: '2027-01',
        liberaPorMesCents: 12_000,
        parcelasRestantes: 2,
      },
      {
        tipo: 'emprestimo',
        id: 'emp',
        nome: 'Sintetico emprestimo',
        mesFinal: '2027-02',
        liberaPorMesCents: 50_010,
        parcelasRestantes: 2,
      },
    ])
  })

  it('usa o valor devido da dívida e separa o que venceu antes do ciclo', async () => {
    const data = world()
    data.loanInstallments!.push(
      loanInstallment({ loanId: 'velho', number: 1, dueDate: '2026-11-10', amountCents: 100 }),
    )
    data.obligations = [{ loanId: 'velho', number: 1, amountDueNow: 130 } as never]
    const result = await recurrenceOverview('u', makeDeps(data).deps)
    expect(result.atrasadosAnteriores.totalCents).toBeGreaterThanOrEqual(130)
    expect(result.atrasadosAnteriores.itens.some((i) => i.valorCents === 130)).toBe(true)
    expect(result.emprestimos.totalCents).toBe(50_000)
  })

  it('ocorrência apagada pelo dono não reaparece', async () => {
    const result = await recurrenceOverview(
      'u',
      makeDeps({ series: [series({ id: 's', materializedUntil: noon('2027-03-01') })] }).deps,
    )
    expect(result.fixas.itens).toEqual([])
    expect(result.pesoPorMes[1]!.fixasCents).toBe(0)
    expect(result.pesoPorMes[4]!.fixasCents).toBe(3000)
  })
})
