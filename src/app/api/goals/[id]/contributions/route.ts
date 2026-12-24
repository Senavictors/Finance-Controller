import { NextRequest, NextResponse } from 'next/server'
import { addContribution } from '@/server/modules/goals/application/add-contribution'
import { goalsRoute, readJsonBody } from '@/server/modules/goals/http/route'
import { contributionSchema } from '@/server/modules/goals/http/schemas'
import { getGoalsDeps } from '@/server/modules/goals/infra/default-deps'

type RouteContext = { params: Promise<{ id: string }> }

export async function POST(request: NextRequest, { params }: RouteContext) {
  return goalsRoute(async ({ userId }) => {
    const { id } = await params
    const body = contributionSchema.parse(await readJsonBody(request))
    const result = await addContribution(userId, id, body, getGoalsDeps())
    return NextResponse.json(result, { status: 201 })
  })
}
