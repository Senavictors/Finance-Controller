import { afterEach, describe, expect, it, vi } from 'vitest'

import { deleteTxn } from '@/app/(app)/lancamentos/txn-api'
import { deletionSubject } from '@/app/(app)/lancamentos/txn-list'

import { formatCurrency } from './format'
import { PERIOD_HEADER, periodFetch, registerPeriodHandlers } from './period-fetch'

const refusal = () =>
  Response.json(
    { code: 'LEDGER_RECONCILED_PERIOD', error: 'sintetico: conferida até 2026-12-20.' },
    { status: 409 },
  )
const saved = () =>
  Response.json({
    ok: true,
    periodoConferido: [
      { accountName: 'sintetico-conta', reconciledUntil: '2026-12-20', differenceCents: -1000 },
    ],
  })

function setup(confirmed: boolean) {
  const fetchMock = vi.fn().mockResolvedValueOnce(refusal()).mockResolvedValueOnce(saved())
  vi.stubGlobal('fetch', fetchMock)
  const confirm = vi.fn(async () => confirmed)
  const notify = vi.fn()
  const unregister = registerPeriodHandlers({ confirm, notify })
  return { fetchMock, confirm, notify, unregister }
}

describe('periodFetch', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('confirmado, reenvia com a liberação e avisa para reconferir', async () => {
    const env = setup(true)
    const response = await periodFetch('/api/sintetico', { method: 'POST', body: '{}' })
    expect(response.status).toBe(200)
    expect(env.confirm).toHaveBeenCalledWith('sintetico: conferida até 2026-12-20.', undefined)
    const init = env.fetchMock.mock.calls[1]![1] as RequestInit
    expect(new Headers(init.headers).get(PERIOD_HEADER)).toBe('true')
    expect(init.body).toBe('{}')
    expect(env.notify.mock.calls[0]![0]).toContain(
      `sintetico-conta (até 20/12/2026, diferença de ${formatCurrency(-1000)})`,
    )
    env.unregister()
  })

  it('exclusão adiada recusada diz o que está sendo excluído', async () => {
    const env = setup(true)
    const subject = deletionSubject({ description: 'sintetico-gasto', date: '2026-09-15' })
    await deleteTxn('sintetico-id', subject)
    expect(env.confirm).toHaveBeenCalledWith(
      'Exclusão do lançamento "sintetico-gasto" de 15/09/2026. sintetico: conferida até 2026-12-20.',
      'Excluir mesmo assim',
    )
    env.unregister()
  })

  it('cancelado, devolve a recusa sem reenviar', async () => {
    const env = setup(false)
    const response = await periodFetch('/api/sintetico', { method: 'POST' })
    expect(response.status).toBe(409)
    expect(env.fetchMock).toHaveBeenCalledTimes(1)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('2026-12-20') })
    env.unregister()
  })
})
