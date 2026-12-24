import { NextResponse } from 'next/server'
import { captureRoute } from '@/server/modules/capture/http/route'
import { getCaptureService } from '@/server/modules/capture/service'

export async function GET() {
  return captureRoute(async ({ userId }) =>
    NextResponse.json(await getCaptureService().getCaptureContext(userId)),
  )
}
