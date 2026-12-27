/** Rotas finas do vínculo de estorno (FC2-EX-22): sessão, Zod, use-case e JSON. */
import { NextResponse } from 'next/server'
import { z } from 'zod'

import type { RefundLine, RefundLinks } from '../application/refund-links'
import { getLedgerService } from '../infra/ledger-service'
import { ledgerRoute, readJsonBody } from './route'

const expenseIdSchema = z.string().min(1).max(64)
const linkSchema = z.object({
  expenseId: expenseIdSchema,
  /** Só reembolso: valor da parte; sem isto, o máximo que cabe. */
  amountCents: z.number().int().positive().optional(),
})
const searchSchema = z.string().max(100)

export interface RefundLineDto {
  id: string
  date: string
  amount: number
  description: string
  accountName: string
}

export interface RefundLinkDto {
  role: 'estorno' | 'reembolso' | null
  /** Reembolso: aceita várias partes. */
  divisible: boolean
  refundOf: RefundLineDto | null
  parts: Array<{ expense: RefundLineDto; amountCents: number }>
  linkedCents: number
  missingCents: number
  /** No gasto: `amount` é o valor da parte. */
  refunds: Array<RefundLineDto & { role: 'estorno' | 'reembolso' }>
  situation: 'estornado' | 'estornado-em-parte' | null
  returnedCents: number
  remainingCents: number
  /** Só com `?candidatos=1`: gastos que aceitam este estorno. */
  candidates?: Array<RefundLineDto & { suggestedCents: number }>
}

const toLine = (line: RefundLine): RefundLineDto => ({
  id: line.id,
  date: line.date.toISOString().slice(0, 10),
  amount: line.amount,
  description: line.description,
  accountName: line.accountName,
})

const toDto = (links: RefundLinks): RefundLinkDto => ({
  role: links.role,
  divisible: links.divisible,
  parts: links.parts.map((part) => ({
    expense: toLine(part.expense),
    amountCents: part.amountCents,
  })),
  linkedCents: links.linkedCents,
  missingCents: links.missingCents,
  refundOf: links.refundOf ? toLine(links.refundOf) : null,
  refunds: links.refunds.map((item) => ({ ...toLine(item), role: item.role })),
  situation: links.situation,
  returnedCents: links.returnedCents,
  remainingCents: links.remainingCents,
})

export function getRefundLink(request: Request, id: string) {
  return ledgerRoute(async ({ userId }) => {
    const service = getLedgerService()
    const query = new URL(request.url).searchParams
    const links = toDto(await service.getRefundLinks({ userId }, id))
    if (query.get('candidatos') !== '1') return NextResponse.json(links)
    const q = searchSchema.parse(query.get('q') ?? '')
    const targets = await service.listRefundTargets({ userId }, id, { q })
    return NextResponse.json({
      ...links,
      candidates: targets.map((item) => ({
        ...toLine(item),
        suggestedCents: item.suggestedCents,
      })),
    })
  })
}

export function postRefundLink(request: Request, id: string) {
  return ledgerRoute(async ({ userId }) => {
    const { expenseId, amountCents } = linkSchema.parse(await readJsonBody(request))
    return NextResponse.json(
      await getLedgerService().linkRefund({ userId }, id, expenseId, amountCents),
    )
  })
}

/** Com `?expenseId=`, remove só a parte daquele gasto. */
export function deleteRefundLink(request: Request, id: string) {
  return ledgerRoute(async ({ userId }) => {
    const expenseId = expenseIdSchema
      .optional()
      .parse(new URL(request.url).searchParams.get('expenseId') ?? undefined)
    return NextResponse.json(await getLedgerService().unlinkRefund({ userId }, id, expenseId))
  })
}
