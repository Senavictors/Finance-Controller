import { NextResponse } from 'next/server'

import { AuthError, requireAuth } from '@/server/auth'

/** Casca das rotas de merchants: sessão (401) -> handler -> erro inesperado 500 sem detalhes. */
export async function merchantsRoute(
  handler: (ctx: { userId: string }) => Promise<NextResponse>,
): Promise<NextResponse> {
  try {
    const { userId } = await requireAuth()
    return await handler({ userId })
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: 'Não autorizado', code: 'UNAUTHORIZED' }, { status: 401 })
    }
    console.error('[merchants] erro inesperado:', error instanceof Error ? error.name : 'unknown')
    return NextResponse.json(
      { error: 'Erro interno do servidor', code: 'INTERNAL' },
      { status: 500 },
    )
  }
}
