import { describe, expect, it, vi } from 'vitest'

import type { AccountView } from '@/server/modules/accounts'
import type { CategoryRecord } from '@/server/modules/categories'
import { LedgerError, type LedgerTxn } from '@/server/modules/ledger'
import { createInMemoryIdempotencyRepository, createRunOnce } from '@/server/modules/idempotency'

import { ToolError } from '../kit'
import { CONTAS_TOOLS, type ContasDeps } from './contas'

function account(id: string, name: string, type: AccountView['type']): AccountView {
  return {
    id,
    name,
    type,
    issuerKey: null,
    networkKey: null,
    colorKey: null,
    icon: null,
    overdraftLimit: 0,
    creditLimit: type === 'CREDIT_CARD' ? 100000 : null,
    closingDay: type === 'CREDIT_CARD' ? 3 : null,
    dueDay: type === 'CREDIT_CARD' ? 10 : null,
    isArchived: false,
    sortOrder: 0,
    balance: { cleared: 1250, pending: 0, planned: 0, current: 1250, projected: 1250 },
    usage: { kind: 'NONE', limit: 0, used: 0, available: 0, excess: 0 },
  }
}

const category = (id: string, key: string, name: string) =>
  ({ id, key, name, type: 'EXPENSE', parentId: null, isArchived: false }) as CategoryRecord

const txn = (patch: Partial<LedgerTxn>) =>
  ({
    id: 'sintetico-txn',
    accountId: 'a1',
    kind: 'EXPENSE',
    amount: -500,
    date: new Date('2027-01-05T12:00:00.000Z'),
    status: 'CLEARED',
    ...patch,
  }) as LedgerTxn

function setup() {
  return {
    runOnce: createRunOnce(createInMemoryIdempotencyRepository()),
    listAccounts: vi.fn(async () => ({
      accounts: [
        account('a1', 'sintetico-corrente', 'CHECKING'),
        account('a2', 'sintetico-poupanca', 'SAVINGS'),
        account('a3', 'sintetico-cartao', 'CREDIT_CARD'),
      ],
      totals: { cash: 2500, investments: 0, cardDebt: 0 },
    })),
    createAccount: vi.fn(),
    updateAccount: vi.fn(),
    setAccountArchived: vi.fn(async () => ({ warnings: [] })),
    deleteAccount: vi.fn(async () => {}),
    listCategories: vi.fn(async () => [
      category('c1', 'mercado', 'Mercado'),
      category('c2', 'custom-outros', 'Outros'),
      category('c3', 'custom-outros-2', 'Outros'),
    ]),
    createCategory: vi.fn(),
    updateCategory: vi.fn(),
    createTransaction: vi.fn(async () => ({ transaction: txn({}), duplicate: false })),
    createTransfer: vi.fn(async () => ({ outgoingId: 'o', incomingId: 'i', duplicate: false })),
    getTransaction: vi.fn(async () => txn({})),
    getRefundLinks: vi.fn(async () => ({
      role: null,
      expense: false,
      divisible: false,
      refundOf: null,
      parts: [],
      linkedCents: 0,
      missingCents: 0,
      refunds: [],
      situation: null,
      returnedCents: 0,
      remainingCents: 0,
    })),
    updateTransaction: vi.fn(async () => {}),
    deleteTransaction: vi.fn(async () => {}),
    listTransactions: vi.fn(async () => []),
    getBalanceAsOf: vi.fn(),
    reconcileAccount: vi.fn(async () => ({
      status: 'MISMATCH' as const,
      before: 1000,
      current: 1000,
      bankBalance: 1500,
      difference: 500,
      existingAdjustment: null,
      pendingUntilDate: 0,
    })),
    listReconciliations: vi.fn(async () => []),
    reorderAccounts: vi.fn(async () => {}),
  } satisfies ContasDeps
}

function call(deps: ContasDeps, name: string, args: unknown) {
  const found = CONTAS_TOOLS.find((item) => item.name === name)
  if (!found) throw new Error(`tool ausente: ${name}`)
  return found.run(deps, { userId: 'sintetico-user' }, args)
}

const expense = {
  date: '2027-01-05',
  amountCents: 500,
  kind: 'expense',
  account: ' Sintetico-Corrente ',
  category: 'mercado',
  description: 'sintetico-compra',
}

describe('CONTAS_TOOLS', () => {
  it('marca escrita e exclusões', () => {
    const destructive = CONTAS_TOOLS.filter((item) => item.destructive)
    expect(destructive.map((item) => item.name)).toEqual(['excluir_conta', 'excluir_transferencia'])
    expect(destructive.every((item) => item.write)).toBe(true)
  })

  it('cria lançamento resolvendo nomes, com data ao meio-dia UTC', async () => {
    const deps = setup()
    await call(deps, 'criar_lancamento', { ...expense, clientRequestId: 'sintetico-req-1' })
    expect(deps.createTransaction).toHaveBeenCalledWith(
      'sintetico-user',
      expect.objectContaining({
        accountId: 'a1',
        categoryId: 'c1',
        kind: 'EXPENSE',
        amount: 500,
        date: new Date('2027-01-05T12:00:00.000Z'),
      }),
      'sintetico-req-1',
    )
  })

  it('sem categoria entra na fila de revisão; com categoria não', async () => {
    const deps = setup()
    await call(deps, 'criar_lancamento', { ...expense, category: undefined })
    await call(deps, 'criar_lancamento', expense)
    const inputs = (deps.createTransaction.mock.calls as unknown[][]).map((c) => c[1])
    expect(inputs).toMatchObject([{ review: 'NEEDS_REVIEW' }, { review: 'REVIEWED' }])
  })

  it('recusa lançamento avulso em cartão', async () => {
    const deps = setup()
    await expect(
      call(deps, 'criar_lancamento', { ...expense, account: 'sintetico-cartao' }),
    ).rejects.toThrow('criar_compra_no_cartao')
    expect(deps.createTransaction).not.toHaveBeenCalled()
  })

  it('pede a chave quando o nome da categoria é ambíguo', async () => {
    await expect(
      call(setup(), 'criar_lancamento', { ...expense, category: 'Outros' }),
    ).rejects.toThrow('custom-outros-2')
  })

  it('traduz erro do ledger em ToolError', async () => {
    const deps = setup()
    deps.getTransaction.mockRejectedValue(
      new LedgerError('LEDGER_TXN_NOT_FOUND', 'Lançamento não encontrado.'),
    )
    await expect(call(deps, 'excluir_transferencia', { id: 'x' })).rejects.toThrow(ToolError)
  })

  it('não apaga como transferência um lançamento comum', async () => {
    const deps = setup()
    await expect(call(deps, 'excluir_transferencia', { id: 'x' })).rejects.toThrow(ToolError)
    expect(deps.deleteTransaction).not.toHaveBeenCalled()
  })

  it('conferir_saldo com dryRun não pede ajuste e responde em reais', async () => {
    const deps = setup()
    const result = await call(deps, 'conferir_saldo', {
      account: 'sintetico-corrente',
      date: '2027-01-05',
      bankBalanceCents: 1500,
      dryRun: true,
    })
    expect(deps.reconcileAccount).toHaveBeenCalledWith(
      'sintetico-user',
      expect.objectContaining({ createAdjustment: false }),
    )
    expect(result).toMatchObject({ previa: true, diferenca: 5 })
  })

  it('lista contas em reais, com dados de cartão', async () => {
    const result = await call(setup(), 'listar_contas', {})
    expect(result).toMatchObject({
      contas: [
        { nome: 'sintetico-corrente', saldo: 12.5 },
        { nome: 'sintetico-poupanca' },
        { nome: 'sintetico-cartao', limite: 1000, diaFechamento: 3, diaVencimento: 10 },
      ],
    })
  })
})

describe('idempotência por clientRequestId (contas)', () => {
  it('repetir criar_conta não cria a segunda', async () => {
    const deps = setup()
    deps.createAccount.mockResolvedValue({
      account: account('a9', 'sintetico-nova', 'CHECKING'),
      warnings: [],
    })
    const args = { name: 'sintetico-nova', type: 'CHECKING', clientRequestId: 'sintetico-pedido-1' }
    const first = (await call(deps, 'criar_conta', args)) as object
    const again = await call(deps, 'criar_conta', args)
    expect(deps.createAccount).toHaveBeenCalledTimes(1)
    expect(again).toEqual({ ...first, jaExistia: true })
  })
})

describe('campos das telas e rotas (contas e lançamentos)', () => {
  it('detalhar_lancamento devolve notas, datas, fatura, série e vínculo', async () => {
    const deps = setup()
    deps.getTransaction.mockResolvedValue(
      txn({
        postedDate: new Date('2027-01-06T12:00:00.000Z'),
        notes: 'sintetico-nota',
        tags: ['pix'],
        review: 'NEEDS_REVIEW',
        merchantId: 'sintetico-loja',
        transferId: 'sintetico-par',
        statementKey: '2027-01',
        seriesId: 'sintetico-serie',
        refundOfId: 'sintetico-gasto',
      }),
    )
    expect(await call(deps, 'detalhar_lancamento', { id: 'x' })).toMatchObject({
      conta: 'sintetico-corrente',
      valor: -5,
      dataDeLancamento: '2027-01-06',
      notas: 'sintetico-nota',
      tags: ['pix'],
      revisao: 'NEEDS_REVIEW',
      estabelecimentoId: 'sintetico-loja',
      transferenciaId: 'sintetico-par',
      fatura: '2027-01',
      serieId: 'sintetico-serie',
      estornoDe: 'sintetico-gasto',
      estornoDeId: 'sintetico-gasto',
    })
  })

  it('criar_lancamento aceita tarifa, juros, ajuste com sinal e campos extras', async () => {
    const deps = setup()
    for (const kind of ['fee', 'interest']) {
      await call(deps, 'criar_lancamento', { ...expense, kind })
    }
    await call(deps, 'criar_lancamento', {
      ...expense,
      category: undefined,
      kind: 'adjustment',
      amountCents: -700,
      tags: ['pix'],
      postedDate: '2027-01-06',
      merchantId: 'sintetico-loja',
      clientRequestId: 'sintetico-req-9',
    })
    const inputs = (deps.createTransaction.mock.calls as unknown[][]).map((c) => c[1])
    expect(inputs).toMatchObject([
      { kind: 'FEE' },
      { kind: 'INTEREST' },
      {
        kind: 'ADJUSTMENT',
        amount: -700,
        tags: ['pix'],
        postedDate: new Date('2027-01-06T12:00:00.000Z'),
        merchantId: 'sintetico-loja',
        review: 'REVIEWED',
      },
    ])
    expect(deps.createTransaction).toHaveBeenLastCalledWith(
      'sintetico-user',
      expect.anything(),
      'sintetico-req-9',
    )
  })

  it('criar_transferencia repassa tags e avisa da reservada', async () => {
    const deps = setup()
    const result = await call(deps, 'criar_transferencia', {
      fromAccount: 'sintetico-corrente',
      toAccount: 'sintetico-poupanca',
      amountCents: 100,
      date: '2027-01-05',
      tags: ['saldo-inicial', 'pix'],
    })
    expect(deps.createTransfer).toHaveBeenCalledWith(
      'sintetico-user',
      expect.objectContaining({ tags: ['saldo-inicial', 'pix'] }),
      undefined,
    )
    expect(result).toHaveProperty('avisos')
  })

  it('criar_conta e atualizar_conta repassam bandeira, cor e ícone', async () => {
    const deps = setup()
    const view = account('a9', 'sintetico-nova', 'CHECKING')
    deps.createAccount.mockResolvedValue({ account: view, warnings: [] })
    deps.updateAccount.mockResolvedValue({ account: view, warnings: [] })
    const keys = { networkKey: 'visa', colorKey: 'cat-1', icon: 'wallet' }
    await call(deps, 'criar_conta', { name: 'sintetico-nova', type: 'CHECKING', ...keys })
    expect(deps.createAccount).toHaveBeenCalledWith('sintetico-user', expect.objectContaining(keys))
    await call(deps, 'atualizar_conta', { account: 'sintetico-corrente', ...keys, icon: null })
    expect(deps.updateAccount).toHaveBeenCalledWith('sintetico-user', 'a1', {
      ...keys,
      icon: null,
    })
  })

  it('listar_contas devolve as chaves visuais e repassa excludeBusiness', async () => {
    const deps = setup()
    const result = await call(deps, 'listar_contas', { excludeBusiness: true })
    expect(deps.listAccounts).toHaveBeenCalledWith('sintetico-user', { excludeBusiness: true })
    expect(result).toMatchObject({
      totais: { caixa: 25 },
      contas: [{ id: 'a1', bandeira: null, cor: null, icone: null }, {}, {}],
    })
  })

  it('reordenar_contas resolve nomes e ids, e repetir dá o mesmo pedido', async () => {
    const deps = setup()
    const args = { accounts: ['sintetico-poupanca', 'a1'] }
    await call(deps, 'reordenar_contas', args)
    await call(deps, 'reordenar_contas', args)
    expect(deps.reorderAccounts.mock.calls).toEqual([
      ['sintetico-user', ['a2', 'a1']],
      ['sintetico-user', ['a2', 'a1']],
    ])
    await expect(call(deps, 'reordenar_contas', { accounts: ['x'] })).rejects.toThrow(ToolError)
  })

  it('atualizar_categoria aceita sortOrder', async () => {
    const deps = setup()
    deps.updateCategory.mockResolvedValue({ key: 'mercado', name: 'Mercado', isArchived: false })
    await call(deps, 'atualizar_categoria', { category: 'mercado', sortOrder: 3 })
    expect(deps.updateCategory).toHaveBeenCalledWith('sintetico-user', 'c1', { sortOrder: 3 })
  })
})
