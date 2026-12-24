import { NextRequest, NextResponse } from 'next/server'

import { accountRoute } from '@/server/modules/accounts/http/route'
import { toBalanceAsOfDto } from '@/server/modules/ledger/http/reconciliation-dto'
import { balanceAsOfQuerySchema } from '@/server/modules/ledger/http/reconciliation-schemas'
import { getReconciliationService } from '@/server/modules/ledger/service'

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return accountRoute(async ({ userId }) => {
    const { id } = await context.params
    const { date } = balanceAsOfQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams))
    const result = await getReconciliationService().getBalanceAsOf({ userId }, id, date)
    return NextResponse.json(toBalanceAsOfDto(result))
  })
}
