import { NextRequest, NextResponse } from 'next/server'
import { getBudgetCycle } from '@/server/modules/budget/application/get-budget-cycle'
import { upsertBudgetCycle } from '@/server/modules/budget/application/upsert-budget-cycle'
import { budgetRoute, readJsonBody } from '@/server/modules/budget/http/route'
import { upsertBudgetCycleSchema } from '@/server/modules/budget/http/schemas'
import { getBudgetDeps } from '@/server/modules/budget/infra/default-deps'

export async function GET() {
  return budgetRoute(async ({ userId, today }) =>
    NextResponse.json(await getBudgetCycle(userId, { today }, getBudgetDeps())),
  )
}

export async function PUT(request: NextRequest) {
  return budgetRoute(async ({ userId, today }) => {
    const body = upsertBudgetCycleSchema.parse(await readJsonBody(request))
    return NextResponse.json(await upsertBudgetCycle(userId, { ...body, today }, getBudgetDeps()))
  })
}
