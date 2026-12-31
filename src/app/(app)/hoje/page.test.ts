import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import HojePage from './page'

const transport = vi.hoisted(() => ({ overview: vi.fn() }))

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
vi.mock('@/server/modules/transport', () => ({ getTransportOverview: transport.overview }))
vi.mock('@/server/modules/transport/infra/default-deps', () => ({ getTransportDeps: () => ({}) }))
vi.mock('./transport-actions', () => ({ markTransportPurposeAction: vi.fn() }))
vi.mock('@/components/shell', () => ({ ScreenHeader: () => null }))

// Dados fictícios.
const overview = (limitCents: number | null) => ({
  today: '2027-01-05',
  cycle: { start: '2027-01-01', end: '2027-01-31', dayIndex: 5, daysInCycle: 31 },
  limitCents,
  status: limitCents === null ? null : 'OK',
  spentCents: 1_800,
  spentTodayCents: 0,
  remainingCents: limitCents === null ? null : limitCents - 1_800,
  byPurpose: { workCents: 0, personalCents: 0, unmarkedCents: 1_800 },
  days: null,
  allowancePerDayCents: null,
  averageWorkPerDayCents: null,
  daysThatFit: null,
  isPartial: false,
  pendingCount: 1,
  items: [],
})

const render = async () => renderToStaticMarkup(await HojePage())

describe('HojePage', () => {
  it('erro na engine Disponível omite só o painel e registra só o nome do erro', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    transport.overview.mockResolvedValue(overview(60_000))

    const page = await render()

    expect(page).toContain('Disponível indisponível agora')
    expect(page).toContain('Nenhum lançamento ainda')
    // O cartão de transporte continua.
    expect(page).toContain('Transporte até 31/01')
    expect(log).toHaveBeenCalledWith('[hoje] disponível falhou:', 'RangeError')
    log.mockRestore()
  })

  it('erro no transporte omite só o cartão e registra só o nome do erro', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    transport.overview.mockRejectedValue(new TypeError('sintetico-segredo'))

    const page = await render()

    expect(page).toContain('Nenhum lançamento ainda')
    expect(page).not.toContain('Transporte até')
    expect(log).toHaveBeenCalledWith('[hoje] transporte falhou:', 'TypeError')
    expect(JSON.stringify(log.mock.calls)).not.toContain('sintetico-segredo')
    log.mockRestore()
  })

  it('sem nenhum lançamento e sem teto, o cartão não aparece', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    transport.overview.mockResolvedValue(overview(null))

    expect(await render()).not.toContain('Transporte até')
    log.mockRestore()
  })
})
