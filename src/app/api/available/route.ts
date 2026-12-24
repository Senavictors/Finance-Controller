import { NextRequest, NextResponse } from 'next/server'
import { getAvailable } from '@/server/modules/budget/application/get-available'
import { budgetRoute } from '@/server/modules/budget/http/route'
import { availableQuerySchema } from '@/server/modules/budget/http/schemas'
import { getAvailableDeps } from '@/server/modules/budget/infra/default-deps'

/** `?date=AAAA-MM-DD` simula o "hoje" e só vale fora de produção. */
export async function GET(request: NextRequest) {
  return budgetRoute(async ({ userId, today }) => {
    const { date } =
      process.env.NODE_ENV === 'production'
        ? { date: undefined }
        : availableQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams))
    return NextResponse.json(
      await getAvailable(userId, { today: date ?? today }, getAvailableDeps()),
    )
  })
}
