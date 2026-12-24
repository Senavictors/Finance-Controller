import { NextRequest, NextResponse } from 'next/server'
import { removeBudgetLine } from '@/server/modules/budget/application/remove-budget-line'
import { upsertBudgetLine } from '@/server/modules/budget/application/upsert-budget-line'
import { budgetRoute, readJsonBody } from '@/server/modules/budget/http/route'
import { updateBudgetLineSchema } from '@/server/modules/budget/http/schemas'
import { getBudgetDeps } from '@/server/modules/budget/infra/default-deps'

type RouteContext = { params: Promise<{ id: string }> }

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  return budgetRoute(async ({ userId, today }) => {
    const { id } = await params
    const body = updateBudgetLineSchema.parse(await readJsonBody(request))
    const line = await upsertBudgetLine(userId, { ...body, id, today }, getBudgetDeps())
    return NextResponse.json({ line })
  })
}

export async function DELETE(_request: NextRequest, { params }: RouteContext) {
  return budgetRoute(async ({ userId, today }) => {
    const { id } = await params
    await removeBudgetLine(userId, id, getBudgetDeps(), today)
    return NextResponse.json({ deleted: true })
  })
}
