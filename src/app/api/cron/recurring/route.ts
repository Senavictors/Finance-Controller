import { NextRequest, NextResponse } from 'next/server'
import { runDailyJob } from '@/server/modules/recurring/application/run-daily-job'
import { cronRoute } from '@/server/modules/recurring/http/route'
import { getRecurringDeps } from '@/server/modules/recurring/infra/default-deps'

export const maxDuration = 60

/** Job diário de recorrências (agendado por serviço cron na Railway, ADR-033). Idempotente. */
export async function GET(request: NextRequest) {
  return cronRoute(request, async () => {
    const result = await runDailyJob(getRecurringDeps())
    console.info('[recurring] job diário', JSON.stringify(result))
    // Falha parcial marca a execução do cron como erro; a próxima repete o que faltou.
    return NextResponse.json(result, { status: result.failed > 0 ? 500 : 200 })
  })
}
