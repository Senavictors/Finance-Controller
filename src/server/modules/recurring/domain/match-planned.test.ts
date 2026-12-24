import { describe, expect, it } from 'vitest'
import {
  matchPlanned,
  merchantSimilarity,
  type MatchCandidate,
  type MatchIncoming,
} from './match-planned'

const planned = (over: Partial<MatchCandidate> = {}): MatchCandidate => ({
  id: 'p1',
  userId: 'u1',
  accountId: 'acc-a',
  date: '2026-10-08',
  amount: -10_000,
  name: 'Operadora Alfa',
  dayTolerance: 3,
  amountTolerancePct: 5,
  ...over,
})

const real = (over: Partial<MatchIncoming> = {}): MatchIncoming => ({
  id: 'r1',
  userId: 'u1',
  accountId: 'acc-a',
  date: '2026-10-09',
  amount: -10_200,
  description: 'Operadora Alfa',
  ...over,
})

describe('matchPlanned', () => {
  it('(a) caso feliz: 0,225 + 0,40 + 0,30 = 0,925', () => {
    const result = matchPlanned(real(), [planned()])
    expect(result.status).toBe('MATCHED')
    expect(result.plannedId).toBe('p1')
    expect(result.candidates[0]).toMatchObject({
      score: 0.925,
      daysApart: 1,
      breakdown: { date: 0.225, amount: 0.4, merchant: 0.3 },
    })
  })

  it('(b) valor fora da tolerância com data e merchant perfeitos: AMBIGUOUS 0,60', () => {
    const result = matchPlanned(real({ date: '2026-10-08', amount: -12_000 }), [planned()])
    expect(result.status).toBe('AMBIGUOUS')
    expect(result.candidates[0]?.score).toBe(0.6)
  })

  it('(c) faixa de valor variável aceita', () => {
    const result = matchPlanned(real({ amount: -12_000 }), [
      planned({ amountMinCents: 8_000, amountMaxCents: 15_000 }),
    ])
    expect(result.status).toBe('MATCHED')
  })

  it('(d) 4 dias de distância: NO_MATCH', () => {
    expect(matchPlanned(real({ date: '2026-10-12' }), [planned()]).status).toBe('NO_MATCH')
  })

  it('(e) conta, usuário, destino, sinal ou série inativa nunca casam (RN-05)', () => {
    for (const over of [
      { accountId: 'acc-b' },
      { userId: 'u2' },
      { toAccountId: 'acc-b' },
      { amount: 10_000 },
      { seriesActive: false },
      { id: 'r1' },
    ]) {
      expect(matchPlanned(real(), [planned(over)]).status).toBe('NO_MATCH')
    }
  })

  it('(f) assinaturas gêmeas: AMBIGUOUS', () => {
    const result = matchPlanned(real(), [planned(), planned({ id: 'p2' })])
    expect(result.status).toBe('AMBIGUOUS')
    expect(result.plannedId).toBeNull()
    expect(result.candidates.map((c) => c.id)).toEqual(['p1', 'p2'])
  })

  it('(g) merchant diferente com valor e data idênticos: AMBIGUOUS 0,70', () => {
    const result = matchPlanned(
      real({ date: '2026-10-08', amount: -10_000, description: 'Padaria Beta' }),
      [planned()],
    )
    expect(result.status).toBe('AMBIGUOUS')
    expect(result.candidates[0]?.score).toBe(0.7)
  })

  it('(h) previsto já casado não volta a ser candidato', () => {
    expect(matchPlanned(real(), [planned({ status: 'CLEARED' })]).status).toBe('NO_MATCH')
  })

  it('vence o candidato com margem sobre o segundo', () => {
    const result = matchPlanned(real({ date: '2026-10-08' }), [
      planned({ id: 'p2', name: 'Academia Gama' }),
      planned({ id: 'p3', name: 'Operadora Alfa', date: '2026-10-09' }),
    ])
    expect(result).toMatchObject({ status: 'MATCHED', plannedId: 'p3' })
  })

  it('mesmo merchantId vale similaridade total', () => {
    const result = matchPlanned(real({ description: 'xyz', merchantId: 'm1' }), [
      planned({ merchantId: 'm1' }),
    ])
    expect(result.candidates[0]?.breakdown.merchant).toBe(0.3)
  })

  it('valor muito baixo, data na borda e merchant diferente: NO_MATCH', () => {
    const result = matchPlanned(
      real({ date: '2026-10-11', amount: -50_000, description: 'Padaria Beta' }),
      [planned()],
    )
    expect(result).toMatchObject({ status: 'NO_MATCH', candidates: [] })
  })
})

describe('merchantSimilarity', () => {
  it('ignora prefixo de gateway, acentos e palavras genéricas', () => {
    expect(merchantSimilarity('PAG*Streamco.com', 'Streamco')).toBe(1)
    expect(merchantSimilarity('Conta de Água', 'Agua')).toBe(1)
    expect(merchantSimilarity('Conta Alfa', 'Conta Beta')).toBe(0)
    expect(merchantSimilarity('Clube Delta Norte', 'Clube Sul')).toBeCloseTo(1 / 4)
    expect(merchantSimilarity('', 'x')).toBe(0)
    expect(merchantSimilarity('pix', 'pix')).toBe(1)
  })
})
