import { NextRequest, NextResponse } from 'next/server'
import { readJsonBody } from '@/server/modules/cards/http/route'
import { captureRoute } from '@/server/modules/capture/http/route'
import { undoCaptureSchema } from '@/server/modules/capture/http/schemas'
import { getCaptureService } from '@/server/modules/capture/service'

export async function POST(request: NextRequest) {
  return captureRoute(async ({ userId }) => {
    const { undoToken } = undoCaptureSchema.parse(await readJsonBody(request))
    return NextResponse.json(await getCaptureService().undoCapture(userId, undoToken))
  })
}
