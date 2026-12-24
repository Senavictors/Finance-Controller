import { NextResponse } from 'next/server'

import { todayInBusinessZone } from '@/lib/period'
import { merchantsRoute } from '@/server/modules/merchants/http/route'
import { getMerchantsService } from '@/server/modules/merchants/service'

export async function GET() {
  return merchantsRoute(async ({ userId }) =>
    NextResponse.json(
      await getMerchantsService().listMerchantMemory(userId, todayInBusinessZone()),
    ),
  )
}
