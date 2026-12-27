/** Casca fina: sessão, use-case e erro sem eco do que foi enviado. */
import { NextResponse } from 'next/server'
import { z } from 'zod'

import { requireAuth } from '@/server/auth'

import type { OwnerIdentifiersRepository } from '../application/ports'
import {
  getOwnerIdentifiers,
  removeOwnerIdentifiers,
  saveOwnerIdentifiers,
} from '../application/use-cases'

async function handle(run: (userId: string) => Promise<object>) {
  try {
    const { userId } = await requireAuth()
    return NextResponse.json(await run(userId), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? 'Dados inválidos.', code: 'VALIDATION_FAILED' },
        { status: 400 },
      )
    }
    if (error instanceof Error && error.name === 'AuthError') {
      return NextResponse.json(
        { error: 'Sessão expirada. Entre de novo.', code: 'UNAUTHORIZED' },
        { status: 401 },
      )
    }
    console.error(
      '[owner-identifiers] erro inesperado:',
      error instanceof Error ? error.name : 'unknown',
    )
    return NextResponse.json(
      { error: 'Não foi possível concluir. Tente de novo.', code: 'INTERNAL_ERROR' },
      { status: 500 },
    )
  }
}

export function ownerIdentifiersRoutes(repo: () => OwnerIdentifiersRepository) {
  return {
    GET: () => handle((userId) => getOwnerIdentifiers(repo(), userId)),
    PUT: (request: Request) =>
      handle(async (userId) =>
        saveOwnerIdentifiers(repo(), userId, await request.json().catch(() => null)),
      ),
    DELETE: () =>
      handle(async (userId) => {
        await removeOwnerIdentifiers(repo(), userId)
        return { names: [], cnpjs: [] }
      }),
  }
}
