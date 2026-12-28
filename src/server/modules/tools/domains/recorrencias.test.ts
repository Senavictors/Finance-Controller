import { describe, expect, it } from 'vitest'

import { recurrenceOverview } from '@/server/modules/recurring'
import {
  makeDeps,
  monthly,
  series,
  txn,
  type World,
} from '@/server/modules/recurring/application/insight-test-helpers'

import { findTool, listTools, type ToolDeps } from '../registry'

const USER = 'sintetico-usuario'

function setup(world: Partial<World> = { txns: monthly() }) {
  const env = makeDeps(world)
  const deps = { dominios: { recorrencias: env.deps } } as unknown as ToolDeps
  const call = async (name: string, args: unknown = {}) =>
    (await findTool(name, { writeEnabled: true })!.run(deps, { userId: USER }, args)) as Record<
      string,
      never
    >
  return { ...env, call }
}

type Listing = { sugestoes: { chave: string }[]; dispensadas: { chave: string }[] }

describe('tools de análise de recorrências', () => {
  it('sugere com as três listas, em reais e sem gravar', async () => {
    const { call, state } = setup()
    expect(await call('sugerir_recorrencias')).toMatchObject({
      hoje: '2026-12-20',
      sugestoes: [{ valorTipico: 30, diaTipico: 10, periodicidade: 'mensal' }],
      jaCadastradas: [],
      dispensadas: [],
    })
    expect(state.dismissals).toEqual([])
  })

  it('diz com o que casou o que já está cadastrado', async () => {
    const { call } = setup({ txns: monthly(), series: [series({ id: 'sintetico-serie' })] })
    expect(await call('sugerir_recorrencias')).toMatchObject({
      sugestoes: [],
      jaCadastradas: [{ casouCom: { motivo: 'serie', id: 'sintetico-serie' } }],
    })
  })

  it('o resumo tem os números do caso de uso e a saúde por série', async () => {
    const { call, deps } = setup({
      // Cobranças ligadas à série; a de dezembro dá dados à conta depois da data prevista.
      txns: [
        ...monthly(3000, undefined, { seriesId: 'sintetico-serie' }),
        txn('2026-12-10', 3000, undefined, { seriesId: 'sintetico-serie' }),
        txn('2026-12-18', 100, 'SINTETICO avulso'),
      ],
      series: [series({ id: 'sintetico-serie', amount: -5000 })],
    })
    const source = await recurrenceOverview(USER, deps)
    const out = (await call('resumo_das_recorrencias')) as unknown as {
      fixas: { total: number; itens: { serieId: string; saude: string }[] }
      totalDeGastos: { falta: number }
      oQueFaltaPagar: number
      pesoPorMes: { total: number }[]
      saudeDasRecorrencias: unknown[]
    }
    expect(out.fixas.total).toBe(source.fixas.totalCents / 100)
    expect(out.totalDeGastos.falta).toBe(source.totalDeGastos.faltaCents / 100)
    expect(out.oQueFaltaPagar).toBe(source.oQueFaltaPagarCents / 100)
    expect(out.pesoPorMes.map((m) => m.total)).toEqual(
      source.pesoPorMes.map((m) => m.totalCents / 100),
    )
    expect(out.pesoPorMes).toHaveLength(12)
    expect(out.saudeDasRecorrencias).toMatchObject([
      {
        serieId: 'sintetico-serie',
        situacao: 'mudou-de-valor',
        mudanca: { valorAntigo: 50, valorNovo: 30 },
      },
    ])
    expect(out.fixas.itens[0]).toMatchObject({
      serieId: 'sintetico-serie',
      saude: 'mudou-de-valor',
    })
    expect(JSON.stringify(out)).not.toContain('Cents')
  })

  it('dispensa, some das sugestões e volta ao desfazer', async () => {
    const { call } = setup()
    const list = async () => (await call('sugerir_recorrencias')) as unknown as Listing
    const [{ chave }] = (await list()).sugestoes

    await call('dispensar_sugestao_de_recorrencia', { chave })
    const hidden = await list()
    expect(hidden.sugestoes).toEqual([])
    expect(hidden.dispensadas).toMatchObject([{ chave, sugestao: { valorTipico: 30 } }])

    expect(await call('desfazer_dispensa_de_recorrencia', { chave })).toEqual({ ok: true, chave })
    const back = await list()
    expect(back.sugestoes).toMatchObject([{ chave }])
    expect(back.dispensadas).toEqual([])
  })

  it('recusa chave inexistente com mensagem clara', async () => {
    const { call } = setup()
    const chave = 'sintetico-inexistente'
    await expect(call('dispensar_sugestao_de_recorrencia', { chave })).rejects.toThrow(
      'Sugestão não encontrada',
    )
    await expect(call('desfazer_dispensa_de_recorrencia', { chave })).rejects.toThrow(
      'Dispensa não encontrada',
    )
  })

  it('sem escrita habilitada só as duas leituras existem', () => {
    const names = listTools({ writeEnabled: false }).map((t) => t.name)
    expect(names).toContain('sugerir_recorrencias')
    expect(names).toContain('resumo_das_recorrencias')
    for (const name of ['dispensar_sugestao_de_recorrencia', 'desfazer_dispensa_de_recorrencia']) {
      expect(findTool(name, { writeEnabled: false })).toBeNull()
      expect(findTool(name, { writeEnabled: true })).not.toBeNull()
    }
  })
})
