import { NextResponse } from 'next/server'

import { importRoute, readImportRequest } from '@/server/modules/imports/http/file-route'
import { runImportFile } from '@/server/modules/imports/service'

export const runtime = 'nodejs'
export const maxDuration = 30

/** Envia um extrato ou fatura (multipart). Com `dryRun=true` devolve só a prévia. */
export async function POST(request: Request) {
  return importRoute(async ({ userId }) => {
    const input = await readImportRequest(request)
    return NextResponse.json(await runImportFile(userId, input))
  })
}
