import { NextRequest, NextResponse } from 'next/server'
import { createSeries } from '@/server/modules/recurring/application/create-series'
import { listSeries, toSeriesView } from '@/server/modules/recurring/application/list-series'
import { todayInZone } from '@/server/modules/recurring/domain/dates'
import { readJsonBody, recurringRoute } from '@/server/modules/recurring/http/route'
import { createSeriesSchema, listSeriesQuerySchema } from '@/server/modules/recurring/http/schemas'
import { getRecurringDeps } from '@/server/modules/recurring/infra/default-deps'

export async function GET(request: NextRequest) {
  return recurringRoute(async ({ userId }) => {
    const query = listSeriesQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams))
    const series = await listSeries(userId, query, getRecurringDeps())
    return NextResponse.json({ series })
  })
}

export async function POST(request: NextRequest) {
  return recurringRoute(async ({ userId }) => {
    const body = createSeriesSchema.parse(await readJsonBody(request))
    const deps = getRecurringDeps()
    const result = await createSeries(userId, body, deps)
    return NextResponse.json(
      {
        series: toSeriesView(result.series, todayInZone(deps.clock())),
        materialized: result.materialized,
      },
      { status: 201 },
    )
  })
}
