import { NextRequest, NextResponse } from 'next/server'
import { getCardsService } from '@/server/modules/cards/infra/cards-service'
import { cardsRoute } from '@/server/modules/cards/http/route'

type RouteContext = { params: Promise<{ accountId: string }> }

export async function POST(_request: NextRequest, { params }: RouteContext) {
  return cardsRoute(async ({ userId }) => {
    const { accountId } = await params
    const { moved, skipped, statementsUpdated, statementsRemoved } =
      await getCardsService().rebuildCardStatements({ userId }, { accountId })
    return NextResponse.json({ moved, skipped, statementsUpdated, statementsRemoved })
  })
}
