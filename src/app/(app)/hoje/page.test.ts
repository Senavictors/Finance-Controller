import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import HojePage from './page'

vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/server/auth', () => ({ validateSession: async () => ({ userId: 'sintetico-user' }) }))
vi.mock('@/server/modules/budget', () => ({
  calendarDayInZone: () => '2027-01-05',
  getAvailable: async () => {
    throw new RangeError('sintetico-segredo')
  },
}))
vi.mock('@/server/modules/budget/infra/default-deps', () => ({ getAvailableDeps: () => ({}) }))
vi.mock('@/server/modules/reports', () => ({ toTxnLine: vi.fn() }))
vi.mock('@/server/modules/reports/service', () => ({
  getFinancialReport: async () => ({ totals: { count: 0 } }),
  listReportTxns: async () => [],
}))
vi.mock('@/components/shell', () => ({ ScreenHeader: () => null }))

describe('HojePage', () => {
  it('erro na engine Disponível omite só o painel e registra só o nome do erro', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    const page = renderToStaticMarkup(await HojePage())

    expect(page).toContain('Disponível indisponível agora')
    expect(page).toContain('Nenhum lançamento ainda')
    expect(log).toHaveBeenCalledWith('[hoje] disponível falhou:', 'RangeError')
    log.mockRestore()
  })
})
