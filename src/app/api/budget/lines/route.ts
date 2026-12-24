import { NextRequest, NextResponse } from 'next/server'
import { upsertBudgetLine } from '@/server/modules/budget/application/upsert-budget-line'
import { budgetRoute, readJsonBody } from '@/server/modules/budget/http/route'
import { createBudgetLineSchema } from '@/server/modules/budget/http/schemas'
import { getBudgetDeps } from '@/server/modules/budget/infra/default-deps'

export async function POST(request: NextRequest) {
  return budgetRoute(async ({ userId, today }) => {
    const body = createBudgetLineSchema.parse(await readJsonBody(request))
    const line = await upsertBudgetLine(userId, { ...body, today }, getBudgetDeps())
    return NextResponse.json({ line }, { status: 201 })
  })
}
