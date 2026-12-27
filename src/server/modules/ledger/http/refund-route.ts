/** Rotas finas do vínculo de estorno (FC2-EX-22): sessão, Zod, use-case e JSON. */
import { NextResponse } from 'next/server'
import { z } from 'zod'

import type { RefundLine, RefundLinks } from '../application/refund-links'
import { getLedgerService } from '../infra/ledger-service'
import { ledgerRoute, readJsonBody } from './route'

const linkSchema = z.object({ expenseId: z.string().min(1).max(64) })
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
  refundOf: RefundLineDto | null
  refunds: Array<RefundLineDto & { role: 'estorno' | 'reembolso' }>
  situation: 'estornado' | 'estornado-em-parte' | null
  returnedCents: number
  remainingCents: number
  /** Só com `?candidatos=1`: gastos que aceitam este estorno. */
  candidates?: RefundLineDto[]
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
    return NextResponse.json({ ...links, candidates: targets.map(toLine) })
  })
}

export function postRefundLink(request: Request, id: string) {
  return ledgerRoute(async ({ userId }) => {
    const { expenseId } = linkSchema.parse(await readJsonBody(request))
    return NextResponse.json(await getLedgerService().linkRefund({ userId }, id, expenseId))
  })
}

export function deleteRefundLink(id: string) {
  return ledgerRoute(async ({ userId }) =>
    NextResponse.json(await getLedgerService().unlinkRefund({ userId }, id)),
  )
}
