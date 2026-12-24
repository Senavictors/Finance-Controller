import { NextRequest, NextResponse } from 'next/server'
import { convertWishToPurchase } from '@/server/modules/goals/application/convert-wish-to-purchase'
import { goalsRoute, readJsonBody } from '@/server/modules/goals/http/route'
import { purchaseSchema } from '@/server/modules/goals/http/schemas'
import { getGoalsDeps } from '@/server/modules/goals/infra/default-deps'

type RouteContext = { params: Promise<{ id: string }> }

export async function POST(request: NextRequest, { params }: RouteContext) {
  return goalsRoute(async ({ userId }) => {
    const { id } = await params
    const { accountId, amountCents, date, installmentCount, categoryId } = purchaseSchema.parse(
      await readJsonBody(request),
    )
    const input = { accountId, amountCents, date, installmentCount, categoryId }
    const result = await convertWishToPurchase(userId, id, input, getGoalsDeps())
    return NextResponse.json(result, { status: result.alreadyPurchased ? 200 : 201 })
  })
}
