import { NextResponse } from 'next/server'
import { getFlex } from '@/server/modules/budget/application/get-flex'
import { budgetRoute } from '@/server/modules/budget/http/route'
import { getBudgetDeps } from '@/server/modules/budget/infra/default-deps'

export async function GET() {
  return budgetRoute(async ({ userId, today }) =>
    NextResponse.json(await getFlex(userId, { today }, getBudgetDeps())),
  )
}
