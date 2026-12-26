import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { DebtError } from '@/server/modules/debts'
import { createInMemoryIdempotencyRepository, createRunOnce } from '@/server/modules/idempotency'

import { ToolError } from '../kit'
import { DIVIDAS_RENDA_TOOLS, type DividasRendaDeps } from './dividas-renda'

const ctx = { userId: 'sintetico-user' }
const REQUEST_ID = '11111111-1111-4111-8111-111111111111'

function fakeDeps(overrides: Partial<DividasRendaDeps> = {}): DividasRendaDeps {
  const base: Partial<DividasRendaDeps> = {
    runOnce: createRunOnce(createInMemoryIdempotencyRepository()),
    listAccounts: async () => [{ id: 'acc-1', name: 'sintetico-conta', type: 'CHECKING' }],
    listCategories: async () => [{ id: 'cat-1', name: 'sintetico-casa', type: 'EXPENSE' }],
    listLoans: async () => [{ id: 'loan-1', name: 'sintetico-emprestimo' }] as never,
    getCaptureContext: async () => ({
      today: '2026-10-10',
      maxInstallments: 48,
      accounts: [
        {
          id: 'acc-1',
          name: 'sintetico-conta',
          type: 'CHECKING',
          issuerKey: null,
          cardConfigured: false,
        },
      ],
      categories: [],
      defaultAccountId: 'acc-1',
    }),
    listMerchantMemory: async () => ({ merchants: [], recent: [] }),
  }
  return { ...base, ...overrides } as DividasRendaDeps
}

const run = async (name: string, deps: DividasRendaDeps, args: unknown) =>
  DIVIDAS_RENDA_TOOLS.find((tool) => tool.name === name)!.run(deps, ctx, args)

describe('tools de dívidas, renda e captura', () => {
  it('têm nomes únicos, schema publicável e exclusões marcadas como destrutivas', () => {
    const names = DIVIDAS_RENDA_TOOLS.map((tool) => tool.name)
    expect(new Set(names).size).toBe(names.length)
    for (const tool of DIVIDAS_RENDA_TOOLS) {
      expect(() => z.toJSONSchema(tool.schema, { io: 'input' })).not.toThrow()
      if (tool.destructive) expect(tool.write).toBe(true)
    }
    expect(DIVIDAS_RENDA_TOOLS.filter((t) => t.destructive).map((t) => t.name)).toEqual([
      'encerrar_ou_excluir_emprestimo',
      'excluir_regra_de_renda',
      'desfazer_lancamento_por_texto',
    ])
  })

  it('paga parcela resolvendo nomes para ids e devolve reais', async () => {
    const payInstallment = vi.fn(async () => ({
      number: 2,
      paidAt: new Date('2026-10-10T12:00:00Z'),
      paidAmountCents: 12345,
      lateChargesCents: 0,
      outstandingCents: 100000,
    }))
    const output = await run(
      'pagar_parcela_de_emprestimo',
      fakeDeps({ payInstallment: payInstallment as never }),
      {
        loan: 'Sintetico-Emprestimo',
        number: 2,
        payDate: '2026-10-10',
        account: 'sintetico-conta',
      },
    )
    expect(payInstallment).toHaveBeenCalledWith('sintetico-user', {
      loanId: 'loan-1',
      number: 2,
      payDate: new Date('2026-10-10T12:00:00.000Z'),
      accountId: 'acc-1',
    })
    expect(output).toMatchObject({ total: 123.45, saldoDevedor: 1000 })
  })

  it('lista dívidas com conta, categoria, encargos e data de contratação', async () => {
    const listDebts = vi.fn(async () => ({
      debts: [
        {
          id: 'loan-1',
          name: 'sintetico-emprestimo',
          outstanding: 1000,
          monthlyInterestCost: 20,
          assumptions: [],
        },
      ],
      totals: { totalOutstanding: 1000, totalMonthlyInterestCost: 20, overdueAmount: 0 },
    }))
    const listLoans = async () => [
      {
        id: 'loan-1',
        accountId: 'acc-1',
        categoryId: 'cat-1',
        notes: 'sintetico-nota',
        lateFeeRate: 0.02,
        lateInterestMonthlyRate: 0.01,
        contractedAt: new Date('2030-01-05T12:00:00Z'),
        principalCents: 2000,
        outstandingCents: 1000,
      },
    ]
    const output = await run(
      'listar_dividas',
      fakeDeps({ listDebts: listDebts as never, listLoans: listLoans as never }),
      {},
    )
    expect(listDebts).toHaveBeenCalledWith('sintetico-user', { includeIdle: false })
    expect(output).toMatchObject({
      dividas: [
        {
          conta: 'sintetico-conta',
          categoria: 'sintetico-casa',
          notas: 'sintetico-nota',
          multaPorAtraso: 0.02,
          jurosDeMoraMensal: 0.01,
          contratadoEm: '2030-01-05',
        },
      ],
    })
  })

  it('traduz erro de domínio para ToolError', async () => {
    const deleteLoan = vi.fn(async () => {
      throw new DebtError('DEBT_LOAN_HAS_PAID_INSTALLMENTS', 'Encerre em vez de apagar.')
    })
    await expect(
      run('encerrar_ou_excluir_emprestimo', fakeDeps({ deleteLoan }), {
        loan: 'loan-1',
        action: 'excluir',
      }),
    ).rejects.toEqual(new ToolError('Encerre em vez de apagar.'))
  })

  it('não apaga campos do perfil MEI que não foram enviados', async () => {
    const upsertMeiProfile = vi.fn(async (_userId: string, input: object) => ({
      profile: { annualCeilingCents: 8100000, ...input },
      das: {},
      warnings: [],
    }))
    await run(
      'atualizar_perfil_mei',
      fakeDeps({
        getMeiProfile: (async () => ({
          openedAt: null,
          annualCeilingCents: 8100000,
          dasAmountCents: 8000,
          dasDueDay: 20,
          dasAccountId: 'acc-1',
          businessAccountId: null,
        })) as never,
        upsertMeiProfile: upsertMeiProfile as never,
      }),
      { dasAmountCents: 8100 },
    )
    expect(upsertMeiProfile.mock.calls[0]![1]).toMatchObject({
      dasAmountCents: 8100,
      dasDueDay: 20,
      dasAccountId: 'acc-1',
    })
  })

  it('dryRun interpreta o texto sem gravar', async () => {
    const createFromDraft = vi.fn()
    const previewDraft = vi.fn(async () => ({
      status: 'CLEARED' as const,
      statement: null,
      schedule: [],
      impactsCycleCash: true,
      cardNotConfigured: false,
    }))
    const output = await run('lancar_por_texto', fakeDeps({ createFromDraft, previewDraft }), {
      text: 'sintetico-mercado 23,90 ontem',
      dryRun: true,
    })
    expect(createFromDraft).not.toHaveBeenCalled()
    expect(output).toMatchObject({
      gravado: false,
      podeGravar: true,
      interpretacao: { valor: 23.9, data: '2026-10-09', conta: 'sintetico-conta' },
    })
  })

  it('gravar exige chave de idempotência e a repassa ao use-case', async () => {
    const createFromDraft = vi.fn(async () => ({
      transactionIds: ['t1'],
      purchaseId: null,
      statement: null,
      impactsCycleCash: true,
      status: 'CLEARED' as const,
      undoToken: REQUEST_ID,
      duplicate: false,
    }))
    const deps = fakeDeps({ createFromDraft })
    const text = 'sintetico-mercado 23,90'
    await expect(run('lancar_por_texto', deps, { text })).rejects.toBeInstanceOf(ToolError)
    await run('lancar_por_texto', deps, { text, clientRequestId: REQUEST_ID })
    expect(createFromDraft).toHaveBeenCalledWith(
      'sintetico-user',
      expect.objectContaining({ clientRequestId: REQUEST_ID, amountCents: 2390 }),
    )
  })

  it('recusa data inexistente e conta desconhecida', async () => {
    await expect(
      run('projecao_de_renda', fakeDeps(), { from: '2026-02-30', to: '2026-03-01' }),
    ).rejects.toThrow()
    await expect(
      run('custo_do_cheque_especial', fakeDeps(), {
        account: 'sintetico-outra',
        month: '2026-10',
      }),
    ).rejects.toBeInstanceOf(ToolError)
  })
})

describe('idempotência por clientRequestId (dívidas)', () => {
  it('repetir o pagamento de parcela devolve o original sem chamar o use-case de novo', async () => {
    const payInstallment = vi.fn(async () => ({
      number: 2,
      paidAt: new Date('2026-10-10T12:00:00Z'),
      paidAmountCents: 12345,
      lateChargesCents: 0,
      outstandingCents: 100000,
    }))
    const deps = fakeDeps({ payInstallment: payInstallment as never })
    const args = {
      loan: 'loan-1',
      number: 2,
      payDate: '2026-10-10',
      account: 'sintetico-conta',
      clientRequestId: 'sintetico-pedido-1',
    }
    const first = (await run('pagar_parcela_de_emprestimo', deps, args)) as object
    const again = await run('pagar_parcela_de_emprestimo', deps, args)
    expect(payInstallment).toHaveBeenCalledTimes(1)
    expect(again).toEqual({ ...first, jaExistia: true })
    expect(again).toMatchObject({ pagaEm: '2026-10-10', total: 123.45 })
  })
})
