import { NextRequest, NextResponse } from 'next/server'
import { createGoal } from '@/server/modules/goals/application/create-goal'
import { listGoals } from '@/server/modules/goals/application/list-goals'
import { goalsRoute, readJsonBody } from '@/server/modules/goals/http/route'
import { createGoalSchema, listGoalsQuerySchema } from '@/server/modules/goals/http/schemas'
import { getGoalsDeps } from '@/server/modules/goals/infra/default-deps'

export async function GET(request: NextRequest) {
  return goalsRoute(async ({ userId }) => {
    const query = listGoalsQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams))
    return NextResponse.json(await listGoals(userId, query, getGoalsDeps()))
  })
}

export async function POST(request: NextRequest) {
  return goalsRoute(async ({ userId }) => {
    const body = createGoalSchema.parse(await readJsonBody(request))
    const goal = await createGoal(userId, body, getGoalsDeps())
    return NextResponse.json({ goal }, { status: 201 })
  })
}
