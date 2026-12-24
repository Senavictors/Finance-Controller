import { describe, expect, it, vi } from 'vitest'

import type { ReportTxn } from '@/server/modules/reports/domain/types'

import { ToolError } from '../kit'
import { RELATORIOS_TOOLS, type RelatoriosDeps } from './relatorios'

const ctx = { userId: 'sintetico-user' }
const txn = (day: string, amount: number, kind: ReportTxn['kind']) =>
  ({
    id: `sintetico-${day}-${kind}`,
    date: new Date(`${day}T12:00:00.000Z`),
    amount,
    kind,
    status: 'CLEARED',
    description: 'sintetico',
    tags: [],
    excludeFromBudget: false,
    account: { id: 'a1', name: 'sintetico-conta', type: 'CHECKING' },
    category: null,
    rootCategory: null,
  }) satisfies ReportTxn

function setup() {
  return {
    listReportTxns: vi.fn(async () => [
      txn('2027-02-10', -1000, 'INTEREST'),
      txn('2027-03-05', 500000, 'INCOME'),
      txn('2027-03-06', -120050, 'EXPENSE'),
      txn('2027-03-07', -1500, 'INTEREST'),
    ]),
    listPaidInstallmentInterest: vi.fn(async () => []),
  } satisfies RelatoriosDeps
}

const run = async (name: string, deps: RelatoriosDeps, args: unknown) =>
  RELATORIOS_TOOLS.find((tool) => tool.name === name)!.run(deps, ctx, args)

const march = { from: '2027-03-01', to: '2027-03-31' }

describe('tools de relatórios', () => {
  it('são todas de leitura', () => {
    expect(RELATORIOS_TOOLS.map((tool) => [tool.name, tool.write])).toEqual([
      ['relatorio_fluxo_de_caixa', false],
      ['relatorio_must_need_want', false],
      ['relatorio_juros_pagos', false],
    ])
  })

  it('fluxo de caixa em reais', async () => {
    await expect(run('relatorio_fluxo_de_caixa', setup(), march)).resolves.toMatchObject({
      entradas: 5000,
      saidas: 1215.5,
      resultado: 3784.5,
      meses: [{ mes: '2027-03', acumulado: 3784.5 }],
    })
  })

  it('natureza em reais e percentual, sem juros', async () => {
    await expect(run('relatorio_must_need_want', setup(), march)).resolves.toMatchObject({
      total: 1200.5,
      naturezas: expect.arrayContaining([
        expect.objectContaining({ natureza: 'Sem natureza', percentual: 100 }),
      ]),
    })
  })

  it('juros comparam com o mês cheio anterior do usuário', async () => {
    const deps = setup()
    await expect(run('relatorio_juros_pagos', deps, march)).resolves.toMatchObject({
      total: 15,
      periodoAnterior: { from: '2027-02-01', to: '2027-02-28', total: 10 },
      variacaoPercentual: 50,
    })
    expect(deps.listReportTxns).toHaveBeenCalledWith('sintetico-user', {
      from: '2027-02-01',
      to: '2027-03-31',
    })
  })

  it('período em dias quebrados compara com a mesma quantidade de dias', async () => {
    await expect(
      run('relatorio_juros_pagos', setup(), { from: '2027-03-11', to: '2027-03-20' }),
    ).resolves.toMatchObject({ periodoAnterior: { from: '2027-03-01', to: '2027-03-10' } })
  })

  it('recusa período invertido e data inexistente', async () => {
    await expect(
      run('relatorio_fluxo_de_caixa', setup(), { from: '2027-03-02', to: '2027-03-01' }),
    ).rejects.toThrow(ToolError)
    await expect(
      run('relatorio_fluxo_de_caixa', setup(), { from: '2027-02-30', to: '2027-03-01' }),
    ).rejects.toThrow()
  })
})
