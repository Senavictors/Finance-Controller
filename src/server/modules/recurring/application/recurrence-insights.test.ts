import { describe, expect, it } from 'vitest'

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

  it('o repositório grava só chaves e data, em chave reservada', async () => {
    const rows = new Map<string, { key: string; scope: string; value: unknown }>()
    const db = {
      memory: {
        findUnique: async () => rows.get('u') ?? null,
        upsert: async ({ create }: { create: { key: string; scope: string; value: unknown } }) => {
          rows.set('u', create)
        },
      },
    } as unknown as PrismaClient
    const repo = createPrismaDismissalRepository(db)
    expect(await repo.list('u')).toEqual([])
    const item = { chave: 'k', chaves: ['k'], dismissedAt: '2026-12-20T12:00:00.000Z' }
    await repo.save('u', [{ ...item, extra: 'nao grava' } as typeof item])
    expect(rows.get('u')).toMatchObject({ key: DISMISSED_SUGGESTIONS_KEY, scope: 'system' })
    expect(rows.get('u')!.value).toEqual({ items: [item] })
    expect(await repo.list('u')).toEqual([item])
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
