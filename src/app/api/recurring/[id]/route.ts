import { NextRequest, NextResponse } from 'next/server'
import { deactivateSeries } from '@/server/modules/recurring/application/deactivate-series'
import { toSeriesView } from '@/server/modules/recurring/application/list-series'
import { updateSeries } from '@/server/modules/recurring/application/update-series'
import { todayInZone } from '@/server/modules/recurring/domain/dates'
import { readJsonBody, recurringRoute } from '@/server/modules/recurring/http/route'
import { updateSeriesSchema } from '@/server/modules/recurring/http/schemas'
import { getRecurringDeps } from '@/server/modules/recurring/infra/default-deps'

type Params = { params: Promise<{ id: string }> }

export async function PATCH(request: NextRequest, { params }: Params) {
  return recurringRoute(async ({ userId }) => {
    const { id } = await params
    const body = updateSeriesSchema.parse(await readJsonBody(request))
    const deps = getRecurringDeps()
    const result = await updateSeries(userId, id, body, deps)
    return NextResponse.json({
      series: toSeriesView(result.series, todayInZone(deps.clock())),
      materialized: result.materialized,
    })
  })
}

/** DELETE = desativar: apaga previstos futuros e mantém o histórico. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  return recurringRoute(async ({ userId }) => {
    const { id } = await params
    const deps = getRecurringDeps()
    const result = await deactivateSeries(userId, id, deps)
    return NextResponse.json({
      series: toSeriesView(result.series, todayInZone(deps.clock())),
      removed: result.removed,
    })
  })
}
