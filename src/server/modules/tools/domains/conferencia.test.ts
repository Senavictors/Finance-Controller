import { describe, expect, it, vi } from 'vitest'

import type { AccountView } from '@/server/modules/accounts'
import { createReconciliationService, LedgerError } from '@/server/modules/ledger'
import {
  InMemoryReconciliationRepository,
  day,
  makeLedgerEnv,
} from '@/server/modules/ledger/testing'

import { ToolError } from '../kit'
import { CONFERENCIA_TOOLS, type ConferenciaDeps } from './conferencia'

function setup() {
  const env = makeLedgerEnv()
  const recon = createReconciliationService({
    ...env.deps,
    reconciliations: new InMemoryReconciliationRepository(),
  })
  const ctx = env.ctx
  const deps: ConferenciaDeps = {
    listAccounts: vi.fn(async () => ({
      accounts: [{ id: 'acc-a', name: 'sintetico-corrente' } as AccountView],
    })),
    undoReconciliation: (userId, input) => recon.undoReconciliation({ userId }, input),
    findSuspects: (userId, input) => recon.findSuspects({ userId }, input),
    listLockedTransactions: (userId, accountId) =>
      recon.listLockedTransactions({ userId }, accountId),
  }
  const add = () =>
    env.svc.createTransaction(ctx, {
      accountId: 'acc-a',
      kind: 'INCOME',
      amount: 100_000,
      date: day('2026-09-10'),
      description: 'sintetico-entrada',
    })
  const call = (name: string, args: unknown) =>
    CONFERENCIA_TOOLS.find((t) => t.name === name)!.run(deps, ctx, args)
  return { env, recon, ctx, deps, add, call }
}

const account = 'sintetico-corrente'

describe('tools de conciliação', () => {
  it('lista travados, desfaz e repetir não faz nada', async () => {
    const { env, recon, ctx, add, call } = setup()
    await add()
    await recon.reconcileAccount(ctx, {
      accountId: 'acc-a',
      asOfDate: day('2026-10-01'),
      bankBalance: 98_500,
      createAdjustment: true,
    })
    await expect(call('listar_lancamentos_travados', { account })).resolves.toMatchObject({
      total: 2,
    })
    await expect(
      call('desfazer_conferencia', { account, date: '2026-10-01' }),
    ).resolves.toMatchObject({
      jaEstavaDesfeita: false,
      lancamentosDestravados: 2,
      ajusteRemovido: -15,
    })
    await expect(
      call('desfazer_conferencia', { account, date: '2026-10-01' }),
    ).resolves.toMatchObject({ jaEstavaDesfeita: true, lancamentosDestravados: 0 })
    expect(env.repo.txns.size).toBe(1)
  })

  it('suspeitos com motivo; sem explicação vem a dica', async () => {
    const { add, call } = setup()
    await add()
    await expect(
      call('listar_suspeitos_da_conferencia', {
        account,
        date: '2026-10-01',
        bankBalanceCents: 98_500,
      }),
    ).resolves.toMatchObject({
      diferenca: -15,
      suspeitos: [{ tipo: 'MISSING_ENTRY_HINT', lancamentos: [] }],
    })
  })

  it('erro do ledger e conta desconhecida viram ToolError', async () => {
    const { deps, call } = setup()
    await expect(call('desfazer_conferencia', { account, date: '2026-10-01' })).rejects.toThrow(
      ToolError,
    )
    await expect(call('listar_lancamentos_travados', { account: 'outra' })).rejects.toThrow(
      'Conta não encontrada',
    )
    deps.findSuspects = vi.fn(async () => {
      throw new LedgerError('RECON_DATE_IN_FUTURE', 'A data da conferência não pode ser futura.')
    })
    await expect(
      call('listar_suspeitos_da_conferencia', {
        account,
        date: '2026-10-01',
        bankBalanceCents: 0,
      }),
    ).rejects.toThrow(ToolError)
  })

  it('só desfazer é escrita destrutiva', () => {
    expect(CONFERENCIA_TOOLS.map((t) => [t.name, t.write, Boolean(t.destructive)])).toEqual([
      ['desfazer_conferencia', true, true],
      ['listar_suspeitos_da_conferencia', false, false],
      ['listar_lancamentos_travados', false, false],
    ])
  })
})
