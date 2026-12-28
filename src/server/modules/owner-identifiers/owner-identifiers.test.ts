import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import type { PrismaClient } from '@/generated/prisma/client'

import {
  getOwnerIdentifiers,
  removeOwnerIdentifiers,
  saveOwnerIdentifiers,
} from './application/use-cases'
import { isValidCnpj } from './domain/identifiers'
import { ownerIdentifiersRoutes } from './http/route'
import { createPrismaOwnerIdentifiersRepository } from './infra/prisma-repository'

const session = vi.hoisted(() => ({ userId: 'sintetico-usuario' as string | null }))
vi.mock('@/server/auth', () => ({
  requireAuth: async () => {
    if (!session.userId) throw Object.assign(new Error('sem sessão'), { name: 'AuthError' })
    return { userId: session.userId }
  },
}))

/** CNPJ fictício montado em tempo de execução. */
function fakeCnpj(base: string): string {
  for (let tail = 0; tail < 100; tail += 1) {
    const value = `${base}${String(tail).padStart(2, '0')}`
    if (isValidCnpj(value)) return value
  }
  throw new Error('sem dígito')
}
const CNPJ = fakeCnpj('000000010001')
const PUNCTUATED = `${CNPJ.slice(0, 2)}.${CNPJ.slice(2, 5)}.${CNPJ.slice(5, 8)}/${CNPJ.slice(8, 12)}-${CNPJ.slice(12)}`

/** Tabela `memories` em memória, só com o que o repositório usa. */
function fakeDb() {
  const rows = new Map<string, { userId: string; key: string; value: unknown; scope: string }>()
  const id = (userId: string, key: string) => `${userId}|${key}`
  const memory = {
    findUnique: async ({ where }: { where: { userId_key: { userId: string; key: string } } }) =>
      rows.get(id(where.userId_key.userId, where.userId_key.key)) ?? null,
    upsert: async ({
      create,
      update,
    }: {
      create: { userId: string; key: string; value: unknown; scope: string }
      update: { value: unknown; scope: string }
    }) => {
      const found = rows.get(id(create.userId, create.key))
      rows.set(id(create.userId, create.key), found ? { ...found, ...update } : create)
    },
    deleteMany: async ({ where }: { where: { userId: string; key: string } }) => {
      rows.delete(id(where.userId, where.key))
    },
  }
  return { rows, db: { memory } as unknown as PrismaClient }
}

describe('cadastro de identificadores', () => {
  it('guarda na chave reservada, só com dígitos, e remove', async () => {
    const { rows, db } = fakeDb()
    const repo = createPrismaOwnerIdentifiersRepository(db)
    const saved = await saveOwnerIdentifiers(repo, 'u', {
      names: ['  Sintetico   Titular '],
      cnpjs: [PUNCTUATED, CNPJ],
    })
    expect(saved).toEqual({ names: ['Sintetico Titular'], cnpjs: [CNPJ] })
    expect([...rows.values()]).toMatchObject([{ key: 'owner-identifiers', scope: 'system' }])
    expect(await getOwnerIdentifiers(repo, 'u')).toEqual(saved)
    expect(await getOwnerIdentifiers(repo, 'outro')).toEqual({ names: [], cnpjs: [] })
    await removeOwnerIdentifiers(repo, 'u')
    expect(rows.size).toBe(0)
  })

  it.each([
    ['nome curto', { names: ['ab'], cnpjs: [] }],
    ['nome longo', { names: ['a'.repeat(121)], cnpjs: [] }],
    ['nomes demais', { names: Array.from({ length: 11 }, (_, i) => `nome ${i}`), cnpjs: [] }],
    ['CNPJ curto', { names: [], cnpjs: ['123'] }],
    ['dígito errado', { names: [], cnpjs: [CNPJ.slice(0, 13) + ((Number(CNPJ[13]) + 1) % 10)] }],
    ['letra no meio', { names: [], cnpjs: [`${CNPJ}a`] }],
    ['CNPJs demais', { names: [], cnpjs: Array.from({ length: 6 }, () => CNPJ) }],
  ])('recusa %s sem repetir o valor', async (_label, input) => {
    const routes = ownerIdentifiersRoutes(() => createPrismaOwnerIdentifiersRepository(fakeDb().db))
    const response = await routes.PUT(
      new Request('http://localhost/api/owner-identifiers', {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
    )
    expect(response.status).toBe(400)
    const body = await response.text()
    for (const value of [...input.names, ...input.cnpjs]) expect(body).not.toContain(value)
  })

  it('a rota exige sessão', async () => {
    session.userId = null
    const routes = ownerIdentifiersRoutes(() => createPrismaOwnerIdentifiersRepository(fakeDb().db))
    expect((await routes.GET()).status).toBe(401)
    session.userId = 'sintetico-usuario'
    expect((await routes.GET()).status).toBe(200)
  })

  it('erro interno não vai para o log com os valores', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const routes = ownerIdentifiersRoutes(() => ({
      find: async () => null,
      remove: async () => {},
      save: async () => {
        throw new Error(`falha ao gravar ${CNPJ}`)
      },
    }))
    const response = await routes.PUT(
      new Request('http://localhost/api/owner-identifiers', {
        method: 'PUT',
        body: JSON.stringify({ names: [], cnpjs: [CNPJ] }),
      }),
    )
    expect(response.status).toBe(500)
    expect(JSON.stringify([log.mock.calls, await response.text()])).not.toContain(CNPJ)
    log.mockRestore()
  })
})

describe('a chave reservada é invisível ao resto do app', () => {
  it('só o repositório do cadastro lê ou escreve a tabela de memória', () => {
    const root = path.resolve(__dirname, '../../..')
    const touching = (readdirSync(root, { recursive: true }) as string[])
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$|^generated\//.test(file))
      .filter((file) =>
        /\.memory\s*\.\s*(find|create|update|upsert|delete|count|aggregate|groupBy)|\bmemories\b/.test(
          readFileSync(path.join(root, file), 'utf8'),
        ),
      )
    // FC2-EX-24: as dispensas de recorrência usam a mesma tabela, cada arquivo só a própria chave.
    expect(touching.sort()).toEqual([
      'server/modules/owner-identifiers/infra/prisma-repository.ts',
      'server/modules/recurring/infra/prisma-dismissal-repository.ts',
    ])
  })
})
