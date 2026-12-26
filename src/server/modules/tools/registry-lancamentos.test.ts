import { describe, expect, it, vi } from 'vitest'

import { LedgerError } from '@/server/modules/ledger'
import type { ReportTxn } from '@/server/modules/reports'

import { findTool, type ToolDeps } from './registry'

const txn = (id: string, patch: Partial<ReportTxn> = {}) =>
  ({
    id,
    date: new Date('2030-01-05T12:00:00.000Z'),
    amount: -500,
    kind: 'EXPENSE',
    status: 'CLEARED',
    description: id,
    tags: [],
    excludeFromBudget: false,
    account: { id: 'a1', name: 'sintetico-conta', type: 'CHECKING' },
    category: null,
    rootCategory: null,
    ...patch,
  }) as ReportTxn

function setup() {
  const deps = {
    listTxns: vi.fn(async () => [
      txn('t1'),
      txn('t2', { status: 'PENDING' }),
      txn('t3', { excludeFromBudget: true }),
    ]),
    listCategories: vi.fn(async () => []),
    updateTxn: vi.fn(async () => {}),
    deleteTxn: vi.fn(async () => {}),
  }
  const call = (name: string, args: unknown) =>
    findTool(name, { writeEnabled: true })!.run(
      deps as unknown as ToolDeps,
      { userId: 'sintetico-u' },
      args,
    ) as Promise<Record<string, unknown>>
  return { deps, call }
}

const period = { from: '2030-01-01', to: '2030-01-31' }
const ids = (result: Record<string, unknown>) =>
  (result.lancamentos as Array<{ id: string }>).map((item) => item.id)

describe('listar_lancamentos', () => {
  it('filtra por situação, inclui fora do orçamento e pagina por cursor', async () => {
    const { call } = setup()
    expect(ids(await call('listar_lancamentos', period))).toEqual(['t2', 't1'])
    expect(ids(await call('listar_lancamentos', { ...period, status: 'PENDING' }))).toEqual(['t2'])
    const all = { ...period, incluirForaDoOrcamento: true, limit: 2 }
    const first = await call('listar_lancamentos', all)
    expect(ids(first)).toEqual(['t3', 't2'])
    const next = await call('listar_lancamentos', { ...all, cursor: first.proximoCursor })
    expect(ids(next)).toEqual(['t1'])
    expect(next.proximoCursor).toBeUndefined()
    await expect(call('listar_lancamentos', { ...period, cursor: 'x' })).rejects.toThrow('Cursor')
  })
})

describe('atualizar_lancamento', () => {
  it('passa todos os campos ao use-case e avisa da tag reservada', async () => {
    const { deps, call } = setup()
    const result = await call('atualizar_lancamento', {
      id: 't1',
      notes: null,
      tags: ['saldo-inicial'],
      postedDate: '2030-01-06',
      merchantId: 'sintetico-loja',
      kind: 'FEE',
      status: 'PENDING',
    })
    expect(deps.updateTxn).toHaveBeenCalledWith('sintetico-u', 't1', {
      notes: null,
      tags: ['saldo-inicial'],
      postedDate: new Date('2030-01-06T12:00:00.000Z'),
      merchantId: 'sintetico-loja',
      kind: 'FEE',
      status: 'PENDING',
    })
    expect(result.avisos).toHaveLength(1)
  })

  it('recusa marcar como conferido: só o fluxo de conferência faz isso', async () => {
    const { deps, call } = setup()
    await expect(async () =>
      call('atualizar_lancamento', { id: 't1', status: 'RECONCILED' }),
    ).rejects.toThrow(/status/)
    expect(deps.updateTxn).not.toHaveBeenCalled()
  })

  it('devolve legível a trava do ledger na edição e na exclusão', async () => {
    const { deps, call } = setup()
    const locked = new LedgerError('LEDGER_RECONCILED_LOCKED', 'Lançamento conciliado.')
    deps.updateTxn.mockRejectedValue(locked)
    deps.deleteTxn.mockRejectedValue(locked)
    await expect(call('atualizar_lancamento', { id: 't1', amountCents: 1 })).rejects.toMatchObject({
      name: 'ToolError',
      message: 'Lançamento conciliado.',
    })
    await expect(call('excluir_lancamento', { id: 't1' })).rejects.toMatchObject({
      name: 'ToolError',
    })
  })
})
