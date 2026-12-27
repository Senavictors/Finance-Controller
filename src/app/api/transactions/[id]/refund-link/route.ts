import {
  deleteRefundLink,
  getRefundLink,
  postRefundLink,
} from '@/server/modules/ledger/http/refund-route'

type RouteContext = { params: Promise<{ id: string }> }

export async function GET(request: Request, { params }: RouteContext) {
  return getRefundLink(request, (await params).id)
}

export async function POST(request: Request, { params }: RouteContext) {
  return postRefundLink(request, (await params).id)
}

export async function DELETE(request: Request, { params }: RouteContext) {
  return deleteRefundLink(request, (await params).id)
}
