import { NextResponse } from 'next/server'

import { importRoute } from '@/server/modules/imports/http/file-route'
import { runUndoImport } from '@/server/modules/imports/service'

export const runtime = 'nodejs'
export const maxDuration = 60

/** Desfaz um lote. Só apaga com `?dryRun=false`; sem isso devolve a prévia. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return importRoute(async ({ userId }) => {
    const { id } = await params
    const dryRun = new URL(request.url).searchParams.get('dryRun') !== 'false'
    return NextResponse.json(await runUndoImport(userId, { batchId: id, dryRun }))
  })
}
