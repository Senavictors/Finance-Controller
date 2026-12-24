import { describe, expect, it } from 'vitest'
import { computeGoalProgress, type ProgressInput } from './progress'

const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`)
const base: ProgressInput = {
  goalId: 'g',
  targetCents: 600_000,
  savedCents: 150_000,
  targetDate: day('2027-04-05'),
  monthlyPaceCents: null,
  today: day('2026-10-05'),
}
const run = (over: Partial<ProgressInput> = {}) => computeGoalProgress({ ...base, ...over })

describe('computeGoalProgress', () => {
  it('fixture da task: 25%, restante e valor mensal', () => {
    expect(run()).toEqual({
      goalId: 'g',
      percent: 25,
      remainingCents: 450_000,
      monthlyNeededCents: 75_000,
      etaDate: null,
      onTrack: null,
    })
  })

  it('sem data: sem valor mensal nem onTrack', () => {
    const p = run({ targetDate: null, monthlyPaceCents: 50_000 })
    expect(p.monthlyNeededCents).toBeNull()
    expect(p.onTrack).toBeNull()
    expect(p.etaDate).toBe('2027-07-05')
  })

  it('ritmo de R$ 500,00/mês: ETA em 9 meses; atrasado para abril, no prazo para outubro', () => {
    const late = run({ monthlyPaceCents: 50_000 })
    expect(late.etaDate).toBe('2027-07-05')
    expect(late.onTrack).toBe(false)
    expect(run({ monthlyPaceCents: 50_000, targetDate: day('2027-10-05') }).onTrack).toBe(true)
  })

  it('meta atingida (ou passada): 100%, sem ETA, no prazo mesmo com data vencida', () => {
    const p = run({ savedCents: 700_000, targetDate: day('2026-01-01'), monthlyPaceCents: 1 })
    expect(p).toMatchObject({
      percent: 100,
      remainingCents: 0,
      monthlyNeededCents: 0,
      etaDate: null,
      onTrack: true,
    })
    expect(run({ savedCents: 600_000, targetDate: null }).onTrack).toBeNull()
  })

  it('data no passado: valor mensal igual ao restante e fora do prazo', () => {
    const p = run({ targetDate: day('2026-09-01') })
    expect(p.monthlyNeededCents).toBe(450_000)
    expect(p.onTrack).toBe(false)
  })

  it('menos de um mês (ou hoje) conta como 1; meses incompletos não contam', () => {
    expect(run({ targetDate: day('2026-10-05') }).monthlyNeededCents).toBe(450_000)
    expect(run({ targetDate: day('2026-12-04') }).monthlyNeededCents).toBe(450_000)
    expect(run({ targetDate: day('2026-12-05') }).monthlyNeededCents).toBe(225_000)
  })

  it('ritmo zero: sem ETA e fora do prazo', () => {
    const p = run({ monthlyPaceCents: 0 })
    expect(p.etaDate).toBeNull()
    expect(p.onTrack).toBe(false)
  })

  it('percentual truncado em 1 casa: 99,99% não vira 100', () => {
    expect(run({ targetCents: 3, savedCents: 1 }).percent).toBe(33.3)
    expect(run({ targetCents: 1_000_000, savedCents: 999_999 }).percent).toBe(99.9)
    expect(run({ targetCents: 0, savedCents: 0 }).percent).toBe(0)
    expect(run({ savedCents: -10 }).remainingCents).toBe(600_000)
  })

  it('dia 31 prende no fim do mês e atravessa o ano', () => {
    const p = run({
      today: day('2026-12-31'),
      targetDate: day('2027-02-28'),
      monthlyPaceCents: 225_000,
    })
    expect(p.etaDate).toBe('2027-02-28')
    expect(p.monthlyNeededCents).toBe(225_000)
    expect(p.onTrack).toBe(true)
  })

  it('previsão externa substitui o ritmo (dívida)', () => {
    const p = run({ externalEtaDate: day('2027-03-10'), monthlyPaceCents: 1 })
    expect(p.etaDate).toBe('2027-03-10')
    expect(p.onTrack).toBe(true)
    const none = run({ externalEtaDate: null, monthlyPaceCents: 1 })
    expect(none.etaDate).toBeNull()
    expect(none.onTrack).toBeNull()
  })
})
