import { NextResponse } from 'next/server'

import { importRoute } from '@/server/modules/imports/http/file-route'
import { removeSavedCsvMapping } from '@/server/modules/imports/service'

export const runtime = 'nodejs'

/** Esquece o mapeamento de CSV salvo de uma conta. */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ accountId: string }> },
) {
  return importRoute(async ({ userId }) => {
    const { accountId } = await params
    return NextResponse.json({ removed: await removeSavedCsvMapping(userId, accountId) })
  })
}
