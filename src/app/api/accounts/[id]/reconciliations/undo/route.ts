import { NextRequest, NextResponse } from 'next/server'

import { accountRoute, readJsonBody } from '@/server/modules/accounts/http/route'
import { undoReconciliationSchema } from '@/server/modules/ledger/http/reconciliation-schemas'
import { getReconciliationService } from '@/server/modules/ledger/service'

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return accountRoute(async ({ userId }) => {
    const { id } = await context.params
    const body = undoReconciliationSchema.parse(await readJsonBody(request))
    const result = await getReconciliationService().undoReconciliation(
      { userId },
      { accountId: id, ...body },
    )
    return NextResponse.json(result)
  })
}
