import { beforeEach, describe, expect, it } from 'vitest'

import {
  createInMemoryMerchantRepository,
  type MemoryTxn,
} from '../infra/in-memory-merchant-repository'
import { createMerchantsService, type MerchantsService } from './merchants-service'

const TODAY = '2026-12-23'

let store: ReturnType<typeof createInMemoryMerchantRepository>
let service: MerchantsService
let sequence = 0

beforeEach(() => {
  store = createInMemoryMerchantRepository()
  sequence = 0
  service = createMerchantsService({ merchants: store.repository, today: () => TODAY })
})

function launch(merchantId: string, patch: Partial<MemoryTxn> = {}): MemoryTxn {
  sequence += 1
  const txn: MemoryTxn = {
    id: `t${sequence}`,
    userId: 'u1',
    merchantId,
    accountId: 'a1',
    categoryId: 'c1',
    date: '2026-12-20',
    kind: 'EXPENSE',
    isRefund: false,
    amountCents: 2500,
    ...patch,
  }
  store.txns.push(txn)
  return txn
}

const resolve = async (description: string, userId = 'u1') =>
  (await service.resolveMerchant(userId, description))!.id

const row = (id: string) => store.merchants.find((m) => m.id === id)!

describe('resolveMerchant', () => {
  it('cria uma vez, reaproveita grafias e não toca na memória', async () => {
    const first = await service.resolveMerchant('u1', 'ifood')
    row(first!.id).recentCategoryIds = ['c1']
    const second = await service.resolveMerchant('u1', 'iFood *Restaurante 12')
    expect(second).toEqual(first)
    expect(first).toEqual({ id: 'm1', key: 'ifood' })
    expect(store.merchants).toHaveLength(1)
    expect(row('m1')).toMatchObject({ name: 'iFood', recentCategoryIds: ['c1'] })
  })

  it('descrição vazia não cria merchant', async () => {
    expect(await service.resolveMerchant('u1', '   ')).toBeNull()
    expect(await service.resolveMerchant('u1', 'pix')).toBeNull()
    expect(store.merchants).toHaveLength(0)
  })

  it('cada usuário tem o seu', async () => {
    expect(await resolve('uber', 'u1')).not.toBe(await resolve('uber', 'u2'))
  })
})

describe('refreshMerchantMemory', () => {
  it('grava categorias, promoção e conta mais usada; repetir não muda nada', async () => {
    const id = await resolve('uber')
    launch(id, { accountId: 'a2', date: '2026-12-01' })
    launch(id, { date: '2026-12-10' })
    launch(id, { date: '2026-12-11' })
    launch(id, { status: 'PLANNED', categoryId: 'c9', date: '2026-12-22' })

    await service.refreshMerchantMemory('u1', id)
    const once = { ...row(id) }
    await service.refreshMerchantMemory('u1', id)

    expect(row(id)).toEqual(once)
    expect(once).toMatchObject({
      recentCategoryIds: ['c1', 'c1', 'c1'],
      defaultCategoryId: 'c1',
      defaultAccountId: 'a1',
    })
  })

  it('depois de editar ou apagar, recalcular corrige a memória', async () => {
    const id = await resolve('uber')
    const txns = [launch(id), launch(id), launch(id)]
    await service.refreshMerchantMemory('u1', id)
    expect(row(id).defaultCategoryId).toBe('c1')

    txns[0]!.categoryId = 'c2'
    await service.refreshMerchantMemory('u1', id)
    expect(row(id).defaultCategoryId).toBeNull()
    expect(row(id).recentCategoryIds).toContain('c2')

    store.txns.length = 0
    await service.refreshMerchantMemory('u1', id)
    expect(row(id)).toMatchObject({
      recentCategoryIds: [],
      defaultCategoryId: null,
      defaultAccountId: null,
    })
  })

  it('transferência e estorno não são aprendidos', async () => {
    const id = await resolve('uber')
    launch(id, { kind: 'TRANSFER' })
    launch(id, { kind: 'INCOME', isRefund: true })
    await service.refreshMerchantMemory('u1', id)
    expect(row(id).recentCategoryIds).toEqual([])
  })

  it('merchant de outro usuário (ou inexistente): não faz nada', async () => {
    const id = await resolve('uber', 'u2')
    launch(id, { userId: 'u2' })
    await service.refreshMerchantMemory('u1', id)
    await service.refreshMerchantMemory('u1', 'nao-existe')
    expect(row(id).recentCategoryIds).toEqual([])
  })
})

describe('listMerchantMemory', () => {
  it('vazio sem lançamentos', async () => {
    await resolve('uber')
    expect(await service.listMerchantMemory('u1', TODAY)).toEqual({ merchants: [], recent: [] })
  })

  it('devolve memória e recentes só do usuário, do uso mais recente', async () => {
    const uber = await resolve('uber')
    const ifood = await resolve('ifood')
    const antigo = await resolve('padaria')
    const alheio = await resolve('spotify', 'u2')
    launch(uber, { date: '2026-12-10' })
    launch(ifood, { date: '2026-12-22', amountCents: 4200 })
    launch(ifood, { date: '2026-12-21', categoryId: null, accountId: 'a2' })
    launch(antigo, { date: '2026-01-10' })
    launch(alheio, { userId: 'u2' })
    // Lançamento de outro usuário apontando para um merchant meu não pode contaminar.
    launch(uber, { userId: 'u2', accountId: 'alheia' })
    await service.refreshMerchantMemory('u1', ifood)

    const { merchants, recent } = await service.listMerchantMemory('u1', TODAY)

    expect(merchants.map((m) => m.key)).toEqual(['ifood', 'uber', 'padaria'])
    expect(merchants[0]).toEqual({
      id: ifood,
      key: 'ifood',
      name: 'iFood',
      defaultCategoryId: null,
      recentCategoryIds: ['c1'],
      accountUsage: [{ accountId: 'a1', count: 1, lastUsedAt: '2026-12-22' }],
      nature: null,
    })
    expect(merchants[2]!.accountUsage).toEqual([])
    expect(recent.map((r) => r.key)).toEqual(['ifood', 'uber'])
    expect(recent[0]).toMatchObject({ count: 2, lastAmountCents: 4200, categoryId: 'c1' })
    expect(JSON.stringify({ merchants, recent })).not.toContain('alheia')
  })

  it('limita a 300 merchants', async () => {
    for (let index = 0; index < 305; index += 1) {
      launch(await resolve(`loja${index}x`))
    }
    const { merchants, recent } = await service.listMerchantMemory('u1', TODAY)
    expect(merchants).toHaveLength(300)
    expect(recent).toHaveLength(8)
  })
})
