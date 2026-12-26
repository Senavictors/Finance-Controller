/**
 * Trava por período conferido nas rotas (FC2-EX-19): o cabeçalho libera a gravação e a resposta
 * ganha `periodoConferido` quando um saldo conferido muda. Aplicado pelas cascas `*Route`.
 */
import { NextResponse } from 'next/server'
import { headers } from 'next/headers'

import { runWithPeriodGate } from '../application/period-gate'

export const PERIOD_HEADER = 'x-permitir-periodo-conferido'

async function allowedByHeader(): Promise<boolean> {
  try {
    return (await headers()).get(PERIOD_HEADER) === 'true'
  } catch {
    // Fora do escopo de uma requisição (testes de rota): sem liberação.
    return false
  }
}

export async function withPeriodGateHttp(
  handler: () => Promise<NextResponse>,
): Promise<NextResponse> {
  const allowReconciledPeriod = await allowedByHeader()
  const { result, impacts } = await runWithPeriodGate({ allowReconciledPeriod }, handler)
  if (impacts.length === 0) return result
  const body = (await result.json()) as object
  return NextResponse.json({ ...body, periodoConferido: impacts }, { status: result.status })
}
