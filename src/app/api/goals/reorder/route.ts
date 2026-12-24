import { NextRequest, NextResponse } from 'next/server'
import { reorderPriorities } from '@/server/modules/goals/application/reorder-priorities'
import { goalsRoute, readJsonBody } from '@/server/modules/goals/http/route'
import { reorderSchema } from '@/server/modules/goals/http/schemas'
import { getGoalsDeps } from '@/server/modules/goals/infra/default-deps'

export async function POST(request: NextRequest) {
  return goalsRoute(async ({ userId }) => {
    const { orderedIds } = reorderSchema.parse(await readJsonBody(request))
    return NextResponse.json(await reorderPriorities(userId, orderedIds, getGoalsDeps()))
  })
}
