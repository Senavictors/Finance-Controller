import { describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '@/generated/prisma/client'
import { createPrismaAvailableReader } from './available-repository'

/** Sem banco: um Prisma falso confere o escopo por `userId` e o mapeamento das colunas. */
const USER = 'user-a'
const noon = (iso: string) => new Date(`${iso}T12:00:00.000Z`)

function setup() {
  const db = {
    account: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'cc', overdraftLimit: 5, balance: { balanceCleared: 10, balancePending: -3 } },
        { id: 'novo', overdraftLimit: 0, balance: null },
      ]),
    },
    transaction: { findFirst: vi.fn(), findMany: vi.fn() },
    creditCardStatement: { findMany: vi.fn() },
    loanInstallment: { findMany: vi.fn() },
  }
  return { db, reader: createPrismaAvailableReader(db as unknown as PrismaClient) }
}

describe('leitor Prisma da engine Disponível', () => {
  it('só contas de caixa ativas do usuário', async () => {
    const { db, reader } = setup()
    expect(await reader.listCashAccounts(USER)).toEqual([
      { id: 'cc', overdraftLimitCents: 5, balanceClearedCents: 10, balancePendingCents: -3 },
      { id: 'novo', overdraftLimitCents: 0, balanceClearedCents: 0, balancePendingCents: 0 },
    ])
    expect(db.account.findMany.mock.calls[0]![0].where).toEqual({
      userId: USER,
      isArchived: false,
      type: { in: ['CHECKING', 'SAVINGS', 'WALLET', 'BUSINESS'] },
    })
  })

  it('próxima renda: o previsto de entrada mais antigo', async () => {
    const { db, reader } = setup()
    db.transaction.findFirst.mockResolvedValueOnce({ date: noon('2026-11-05') })
    expect(await reader.findNextIncomeDate(USER, ['cc'])).toBe('2026-11-05')
    db.transaction.findFirst.mockResolvedValueOnce(null)
    expect(await reader.findNextIncomeDate(USER, ['cc'])).toBeNull()
    expect(db.transaction.findFirst.mock.calls[0]![0]).toMatchObject({
      where: { userId: USER, status: 'PLANNED', amount: { gt: 0 } },
      orderBy: { date: 'asc' },
    })
  })

  it('previstos com a outra perna da transferência, em duas consultas', async () => {
    const { db, reader } = setup()
    const row = {
      id: 't1',
      accountId: 'cc',
      amount: -100,
      date: noon('2026-10-10'),
      description: 'Pagamento',
      occurrenceKey: null,
      transferId: 'x',
      series: null,
      loanInstallment: null,
    }
    db.transaction.findMany
      .mockResolvedValueOnce([row, { ...row, id: 't2', transferId: null }])
      .mockResolvedValueOnce([
        { id: 't1', transferId: 'x', accountId: 'cc', statementId: null },
        { id: 't9', transferId: 'x', accountId: 'cartao', statementId: 'f1' },
      ])
    const rows = await reader.listPlanned(USER, { accountIds: ['cc'], until: '2026-11-05' })
    expect(rows.map((r) => r.counterpart)).toEqual([
      { accountId: 'cartao', statementId: 'f1' },
      null,
    ])
    expect(rows[0]).toMatchObject({ amountCents: -100, date: '2026-10-10' })
    for (const call of db.transaction.findMany.mock.calls) {
      expect(call[0].where.userId).toBe(USER)
    }
  })

  it('sem transferência não faz a segunda consulta', async () => {
    const { db, reader } = setup()
    db.transaction.findMany.mockResolvedValue([])
    await reader.listPlanned(USER, { accountIds: ['cc'], until: '2026-11-05' })
    expect(db.transaction.findMany).toHaveBeenCalledTimes(1)
  })

  it('faturas e parcelas quitadas só do usuário', async () => {
    const { db, reader } = setup()
    db.creditCardStatement.findMany.mockResolvedValue([
      {
        id: 'f1',
        accountId: 'cartao',
        dueDate: noon('2026-10-20'),
        totalAmount: 100,
        paidAmount: 40,
        account: { name: 'Cartão fictício' },
      },
    ])
    db.loanInstallment.findMany.mockResolvedValue([
      { loanId: 'emp', number: 1, dueDate: noon('2026-10-01') },
    ])
    expect(await reader.listStatements(USER, { until: '2026-11-05' })).toEqual([
      {
        id: 'f1',
        accountId: 'cartao',
        cardName: 'Cartão fictício',
        dueDate: '2026-10-20',
        totalCents: 100,
        paidCents: 40,
      },
    ])
    expect(await reader.listSettledInstallments(USER, ['emp'])).toEqual([
      { loanId: 'emp', number: 1, dueDate: '2026-10-01' },
    ])
    expect(db.creditCardStatement.findMany.mock.calls[0]![0].where.userId).toBe(USER)
    expect(db.loanInstallment.findMany.mock.calls[0]![0].where.loan).toEqual({ userId: USER })
  })
})
