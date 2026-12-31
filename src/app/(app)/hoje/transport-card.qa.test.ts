/** QA da FC2-EX-37: fronteira do teto no cartão (dados fictícios). */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { TransportOverview } from '@/server/modules/transport'

import { TransportCard } from './_components/transport-card'

vi.mock('./transport-actions', () => ({ markTransportPurposeAction: vi.fn() }))

const atLimit: TransportOverview = {
  today: '2026-10-20',
  cycle: { start: '2026-10-05', end: '2026-11-04', dayIndex: 16, daysInCycle: 31 },
  limitCents: 60_000,
  status: 'OVER',
  spentCents: 60_000,
  spentTodayCents: 11_000,
  remainingCents: 0,
  byPurpose: { workCents: 60_000, personalCents: 0, unmarkedCents: 0 },
  days: { total: 21, elapsed: 10, remaining: 11, isTodayPresential: true },
  allowancePerDayCents: 1_000,
  averageWorkPerDayCents: 4_900,
  daysThatFit: 2,
  isPartial: false,
  pendingCount: 0,
  items: [],
}

describe('TransportCard na fronteira do teto', () => {
  // Gasto igual ao teto em dia presencial: a barra fica na cor de estouro e nenhum texto diz a
  // situação (spec 5, "Situação sempre em texto também").
  it('diz em texto que o teto foi atingido', () => {
    const html = renderToStaticMarkup(createElement(TransportCard, { overview: atLimit }))
    expect(html).toMatch(/perto do teto|no teto|atingid|acabou|Passou/i)
  })
})
