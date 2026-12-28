/** QA da FC2-EX-24: a tela mostra os totais recebidos, sem refazer somas. Dados sintéticos. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { RecurrenceList } from '@/components/planejar/recorrencias/recurrence-list'
import { SummaryCard } from '@/components/planejar/recorrencias/summary-card'
import { WeightSection } from '@/components/planejar/recorrencias/weight-section'
import type { RecurrenceOverviewResult } from '@/server/modules/recurring'

const item = {
  id: 'i',
  grupo: 'fixas' as const,
  nome: 'sintetico-item',
  valorCents: 100,
  data: '2026-12-10',
  contaId: null,
  conta: null,
  situacao: 'prevista' as const,
  serieId: null,
  transacaoId: null,
  parcela: null,
}
// Totais de propósito diferentes da soma dos itens.
const group = (totalCents: number) => ({ totalCents, pagoCents: 0, faltaCents: 0, itens: [item] })

const overview: RecurrenceOverviewResult = {
  hoje: '2026-12-20',
  ciclo: { inicio: '2026-12-01', fim: '2026-12-31' },
  fixas: group(11_100),
  parcelasDeCartao: group(22_200),
  emprestimos: group(33_300),
  repasses: group(44_400),
  totalDeGastos: { totalCents: 55_500, pagoCents: 66_600, faltaCents: 77_700 },
  atrasadosAnteriores: { totalCents: 0, itens: [] },
  pesoPorMes: [
    {
      mes: '2026-12',
      fixasCents: 100,
      parcelasCents: 100,
      emprestimosCents: 100,
      totalCents: 88_800,
    },
  ],
  terminos: [],
  oQueFaltaPagarCents: 99_900,
  sugestoesCount: 0,
}

describe('QA: a tela não recalcula', () => {
  it('usa os totais do caso de uso', () => {
    const out = [
      renderToStaticMarkup(createElement(SummaryCard, { overview })),
      renderToStaticMarkup(createElement(RecurrenceList, { overview, health: null })),
      renderToStaticMarkup(createElement(WeightSection, { overview })),
    ].join('')
    for (const value of [111, 222, 333, 444, 555, 666, 888, 999]) {
      expect(out).toContain(`${value},00`)
    }
  })
})
