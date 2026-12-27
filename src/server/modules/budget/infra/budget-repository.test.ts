import { describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '@/generated/prisma/client'
import { createPrismaBudgetRepository } from './budget-repository'

/** Sem banco: um Prisma falso confere o escopo por `userId` e o mapeamento das colunas. */
const USER = 'user-a'
const noon = (iso: string) => new Date(`${iso}T12:00:00.000Z`)

const cycleRow = {
  id: 'cycle-1',
  userId: USER,
  startDate: noon('2026-10-05'),
  endDate: noon('2026-11-04'),
  flexAmount: 90_000,
  cushion: 100,
  expectedIncome: null,
}
const lineRow = {
  id: 'line-1',
  cycleId: 'cycle-1',
  bucket: 'FLEX' as const,
  categoryId: null,
  label: 'Linha',
  plannedCents: 1_000,
  createdAt: noon('2026-10-05'),
}
const line = {
  id: 'line-1',
  cycleId: 'cycle-1',
  bucket: 'FLEX',
  categoryId: null,
  label: 'Linha',
  plannedCents: 1_000,
}

function setup() {
  const db = {
    userSettings: { findUnique: vi.fn().mockResolvedValue(null) },
    budgetCycle: {
      findUnique: vi.fn().mockResolvedValue({ ...cycleRow, lines: [lineRow] }),
      upsert: vi.fn().mockResolvedValue(cycleRow),
      findFirstOrThrow: vi.fn().mockResolvedValue({ id: 'cycle-1' }),
    },
    budgetLine: {
      findFirst: vi.fn().mockResolvedValue(lineRow),
      findMany: vi.fn().mockResolvedValue([lineRow]),
      create: vi.fn().mockResolvedValue(lineRow),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    category: { findMany: vi.fn().mockResolvedValue([]) },
    transaction: { findMany: vi.fn().mockResolvedValue([]) },
  }
  return { db, repo: createPrismaBudgetRepository(db as unknown as PrismaClient) }
}

describe('repositório Prisma do orçamento', () => {
  it('linhas são sempre filtradas pelo ciclo do usuário', async () => {
    const { db, repo } = setup()
    const owned = { id: 'line-1', cycle: { userId: USER } }

    expect(await repo.findLine(USER, 'line-1')).toEqual(line)
    expect(db.budgetLine.findFirst).toHaveBeenCalledWith({ where: owned })
    expect(await repo.listLines(USER, 'cycle-1')).toEqual([line])
    expect(db.budgetLine.findMany.mock.calls[0]![0].where).toEqual({
      cycleId: 'cycle-1',
      cycle: { userId: USER },
    })
    const data = { bucket: 'FLEX' as const, categoryId: null, label: 'Linha', plannedCents: 1_000 }
    await repo.updateLine(USER, 'line-1', data)
    expect(db.budgetLine.updateMany.mock.calls[0]![0].where).toEqual(owned)
    expect(await repo.deleteLine(USER, 'line-1')).toBe(true)
    expect(db.budgetLine.deleteMany).toHaveBeenCalledWith({ where: owned })
  })

  it('linha alheia não é alterada nem removida; ciclo alheio não recebe linha', async () => {
    const { db, repo } = setup()
    db.budgetLine.updateMany.mockResolvedValue({ count: 0 })
    db.budgetLine.deleteMany.mockResolvedValue({ count: 0 })
    db.budgetCycle.findFirstOrThrow.mockRejectedValue(new Error('not found'))
    const data = { bucket: 'FLEX' as const, categoryId: null, label: 'X', plannedCents: 1 }

    expect(await repo.updateLine(USER, 'line-1', data)).toBeNull()
    expect(await repo.deleteLine(USER, 'line-1')).toBe(false)
    await expect(repo.insertLine(USER, 'cycle-9', data)).rejects.toThrow()
    expect(db.budgetLine.create).not.toHaveBeenCalled()
  })

  it('ciclo: chave por usuário e datas ao meio-dia UTC', async () => {
    const { db, repo } = setup()
    const found = await repo.findCycle(USER, '2026-10-05')
    expect(found?.cycle).toMatchObject({ startDate: '2026-10-05', flexCents: 90_000 })
    expect(found?.lines).toEqual([line])
    await repo.upsertCycle(
      USER,
      { startDate: '2026-10-05', endDate: '2026-11-04' },
      { flexCents: 0, cushionCents: 7 },
    )
    const call = db.budgetCycle.upsert.mock.calls[0]![0]
    expect(call.where).toEqual({
      userId_startDate: { userId: USER, startDate: noon('2026-10-05') },
    })
    expect(call.create).toMatchObject({ userId: USER, flexAmount: 0, cushion: 7 })
    expect(call.update.flexAmount).toBeUndefined()
    expect(await repo.getSettings(USER)).toEqual({ cycleMode: 'INCOME_CYCLE', cushionCents: 0 })
  })

  it('lê lançamentos e categorias só do usuário, sem PLANNED', async () => {
    const { db, repo } = setup()
    db.transaction.findMany.mockResolvedValue([
      { id: 't1', date: noon('2026-10-06'), status: 'CLEARED', account: { type: 'CHECKING' } },
      { id: 't2', date: noon('2026-10-07'), status: 'PLANNED', account: { type: 'CREDIT_CARD' } },
    ])
    const rows = await repo.listCycleTransactions(USER, {
      start: '2026-10-05',
      end: '2026-11-04',
      today: '2026-10-08',
    })
    expect(rows).toEqual([
      { id: 't1', date: '2026-10-06', status: 'CLEARED', accountType: 'CHECKING' },
      { id: 't2', date: '2026-10-07', status: 'PENDING', accountType: 'CREDIT_CARD' },
    ])
    expect(db.transaction.findMany.mock.calls[0]![0].where).toMatchObject({
      userId: USER,
      date: {
        gte: new Date('2026-10-05T00:00:00.000Z'),
        lte: new Date('2026-11-04T23:59:59.999Z'),
      },
    })
    // Só despesa e estorno (vinculado ou importado): receita comum, transferência e fatura nem são lidas.
    const [byStatus, byKind] = db.transaction.findMany.mock.calls[0]![0].where.AND
    // `PLANNED` só entra se for parcela de cartão com data já alcançada.
    expect(byStatus.OR).toEqual([
      { status: { not: 'PLANNED' } },
      {
        status: 'PLANNED',
        date: { lte: new Date('2026-10-08T23:59:59.999Z') },
        account: { is: { type: 'CREDIT_CARD' } },
        cardInstallment: { isNot: null },
      },
    ])
    // Ocorrência de série (e o estorno dela) é compromisso fixo, não gasto flex.
    expect(byKind.OR).toEqual([
      { kind: 'EXPENSE', seriesId: null },
      { kind: 'INCOME', refundOf: { is: { kind: 'EXPENSE', seriesId: null } } },
      { kind: 'ADJUSTMENT', seriesId: null, refundOf: { is: { kind: 'EXPENSE', seriesId: null } } },
      { kind: { in: ['INCOME', 'ADJUSTMENT'] }, seriesId: null, refundAllocations: { some: {} } },
      { kind: 'ADJUSTMENT', tags: { has: 'estorno' }, seriesId: null, refundOfId: null },
      { kind: 'INCOME', tags: { hasEvery: ['estorno', 'pix'] }, seriesId: null, refundOfId: null },
    ])
    expect(db.transaction.findMany.mock.calls[0]![0].select).toMatchObject({
      tags: true,
      description: true,
      account: { select: { type: true } },
    })
    await repo.listExpenseCategories(USER)
    expect(db.category.findMany.mock.calls[0]![0].where).toEqual({
      userId: USER,
      type: 'EXPENSE',
    })
  })

  it('herança: busca o ciclo anterior do usuário e cria com as linhas sem sobrescrever', async () => {
    const { db, repo } = setup()
    const findFirst = vi.fn().mockResolvedValue({ ...cycleRow, lines: [lineRow] })
    Object.assign(db.budgetCycle, { findFirst })
    db.budgetCycle.upsert.mockResolvedValue({ ...cycleRow, lines: [lineRow] })

    expect((await repo.findLatestCycleBefore(USER, '2026-11-05'))?.lines).toEqual([line])
    expect(findFirst.mock.calls[0]![0]).toMatchObject({
      where: { userId: USER, startDate: { lt: noon('2026-11-05') } },
      orderBy: { startDate: 'desc' },
    })

    const data = { bucket: 'FLEX' as const, categoryId: null, label: 'Linha', plannedCents: 1_000 }
    await repo.createCycleWithLines(
      USER,
      {
        startDate: '2026-11-05',
        endDate: '2026-12-04',
        flexCents: 90_000,
        cushionCents: 100,
        expectedIncomeCents: null,
      },
      [data],
    )
    const call = db.budgetCycle.upsert.mock.calls[0]![0]
    expect(call.where).toEqual({
      userId_startDate: { userId: USER, startDate: noon('2026-11-05') },
    })
    expect(call.create).toMatchObject({
      userId: USER,
      flexAmount: 90_000,
      cushion: 100,
      lines: { create: [data] },
    })
    expect(call.update).toEqual({})
  })

  it('cria a linha no ciclo conferido como do usuário', async () => {
    const { db, repo } = setup()
    const data = { bucket: 'FLEX' as const, categoryId: null, label: 'Linha', plannedCents: 1_000 }

    expect(await repo.insertLine(USER, 'cycle-1', data)).toEqual(line)
    expect(db.budgetCycle.findFirstOrThrow.mock.calls[0]![0].where).toEqual({
      id: 'cycle-1',
      userId: USER,
    })
    expect(db.budgetLine.create).toHaveBeenCalledWith({ data: { ...data, cycleId: 'cycle-1' } })
  })
})
