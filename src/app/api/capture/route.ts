import { NextRequest, NextResponse } from 'next/server'
import { readJsonBody } from '@/server/modules/cards/http/route'
import { captureRoute } from '@/server/modules/capture/http/route'
import { createFromDraftSchema } from '@/server/modules/capture/http/schemas'
import { getCaptureService } from '@/server/modules/capture/service'

export async function POST(request: NextRequest) {
  return captureRoute(async ({ userId }) => {
    const input = createFromDraftSchema.parse(await readJsonBody(request))
    const result = await getCaptureService().createFromDraft(userId, input)
    return NextResponse.json(result, { status: result.duplicate ? 200 : 201 })
  })
}
