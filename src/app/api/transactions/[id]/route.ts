import { NextRequest, NextResponse } from 'next/server'
import { getLedgerService } from '@/server/modules/ledger/infra/ledger-service'
import { toTransactionDto } from '@/server/modules/ledger/http/dto'
import { ledgerRoute, readJsonBody } from '@/server/modules/ledger/http/route'
import { updateTransactionSchema } from '@/server/modules/ledger/http/schemas'
import { getMerchantsService } from '@/server/modules/merchants/service'

type RouteContext = { params: Promise<{ id: string }> }

/**
 * A memória do estabelecimento é um cache recalculado do ledger: depois de editar ou apagar um
 * lançamento, recalcula. Falha aqui não desfaz a mutação, que já foi gravada.
 */
async function refreshMerchantMemory(userId: string, merchantId: string | null) {
  if (!merchantId) return
  try {
    await getMerchantsService().refreshMerchantMemory(userId, merchantId)
  } catch (error) {
    console.error(
      '[merchants] falha ao recalcular a memória:',
      error instanceof Error ? error.name : 'unknown',
    )
  }
}

export async function GET(_request: NextRequest, { params }: RouteContext) {
  return ledgerRoute(async ({ userId }) => {
    const { id } = await params
    const transaction = await getLedgerService().getTransaction({ userId }, id)
    return NextResponse.json({ transaction: toTransactionDto(transaction) })
  })
}

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  return ledgerRoute(async ({ userId }) => {
    const { id } = await params
    const body = updateTransactionSchema.parse(await readJsonBody(request))
    const result = await getLedgerService().updateTransaction({ userId }, id, body)
    await refreshMerchantMemory(userId, result.transaction.merchantId)
    return NextResponse.json({
      transaction: toTransactionDto(result.transaction),
      counterpart: result.counterpart ? toTransactionDto(result.counterpart) : null,
      positions: result.positions,
      warnings: result.warnings,
    })
  })
}

export async function DELETE(_request: NextRequest, { params }: RouteContext) {
  return ledgerRoute(async ({ userId }) => {
    const { id } = await params
    const ledger = getLedgerService()
    const { merchantId } = await ledger.getTransaction({ userId }, id)
    const result = await ledger.deleteTransaction({ userId }, id)
    await refreshMerchantMemory(userId, merchantId)
    return NextResponse.json(result)
  })
}
