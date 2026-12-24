import { NextRequest, NextResponse } from 'next/server'
import { archiveGoal } from '@/server/modules/goals/application/archive-goal'
import { updateGoal } from '@/server/modules/goals/application/update-goal'
import { goalsRoute, readJsonBody } from '@/server/modules/goals/http/route'
import { updateGoalSchema } from '@/server/modules/goals/http/schemas'
import { getGoalsDeps } from '@/server/modules/goals/infra/default-deps'

type RouteContext = { params: Promise<{ id: string }> }

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  return goalsRoute(async ({ userId }) => {
    const { id } = await params
    const body = updateGoalSchema.parse(await readJsonBody(request))
    return NextResponse.json({ goal: await updateGoal(userId, id, body, getGoalsDeps()) })
  })
}

export async function DELETE(_request: NextRequest, { params }: RouteContext) {
  return goalsRoute(async ({ userId }) => {
    const { id } = await params
    return NextResponse.json({ goal: await archiveGoal(userId, id, getGoalsDeps()) })
  })
}
