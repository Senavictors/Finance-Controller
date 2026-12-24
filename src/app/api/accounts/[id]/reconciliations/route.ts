import { NextRequest, NextResponse } from 'next/server'

import { accountRoute } from '@/server/modules/accounts/http/route'
import { toReconciliationDto } from '@/server/modules/ledger/http/reconciliation-dto'
import { getReconciliationService } from '@/server/modules/ledger/service'

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return accountRoute(async ({ userId }) => {
    const { id } = await context.params
    const rows = await getReconciliationService().listReconciliations({ userId }, id)
    return NextResponse.json({ reconciliations: rows.map(toReconciliationDto) })
  })
}
