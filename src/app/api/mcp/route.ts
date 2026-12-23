import { NextResponse } from 'next/server'

import { isMcpAuthorized } from '@/server/auth/secrets'
import { handleMcpMessage, type JsonRpcResponse } from '@/server/modules/tools/mcp'
import { getToolDeps, isMcpWriteEnabled, resolveOwnerId } from '@/server/modules/tools/service'

export const dynamic = 'force-dynamic'
export const maxDuration = 240

const MAX_BODY_BYTES = 4 * 1024 * 1024

function rpcError(status: number, code: number, message: string, headers?: HeadersInit) {
  return NextResponse.json(
    { jsonrpc: '2.0', id: null, error: { code, message } },
    { status, headers },
  )
}

/** Endpoint MCP (Streamable HTTP, sem estado): `Authorization: Bearer <MCP_TOKEN>`. */
export async function POST(request: Request) {
  if (!isMcpAuthorized(request.headers)) {
    return rpcError(401, -32001, 'Não autorizado.', { 'WWW-Authenticate': 'Bearer' })
  }

  const raw = await request.text()
  if (raw.length > MAX_BODY_BYTES) return rpcError(413, -32600, 'Requisição grande demais.')
  let payload: unknown
  try {
    payload = JSON.parse(raw)
  } catch {
    return rpcError(400, -32700, 'JSON inválido.')
  }

  const userId = await resolveOwnerId()
  if (!userId) return rpcError(503, -32002, 'Nenhum dono cadastrado.')

  const deps = getToolDeps()
  const ctx = { userId }
  const opts = { writeEnabled: isMcpWriteEnabled() }

  if (Array.isArray(payload)) {
    const responses: JsonRpcResponse[] = []
    for (const message of payload.slice(0, 20)) {
      const response = await handleMcpMessage(message, deps, ctx, opts)
      if (response) responses.push(response)
    }
    return responses.length > 0
      ? NextResponse.json(responses)
      : new NextResponse(null, { status: 202 })
  }

  const response = await handleMcpMessage(payload, deps, ctx, opts)
  return response ? NextResponse.json(response) : new NextResponse(null, { status: 202 })
}

/** Sem stream iniciado pelo servidor nem sessão: GET e DELETE não se aplicam. */
export function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } })
}

export function DELETE() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } })
}
