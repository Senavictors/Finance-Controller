import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'
import { BudgetError } from '../domain/errors'
import { budgetRoute, mapBudgetErrorToHttp, readJsonBody } from './route'
import { createBudgetLineSchema, updateBudgetLineSchema, upsertBudgetCycleSchema } from './schemas'

const requireAuth = vi.hoisted(() => vi.fn())
vi.mock('@/server/auth', () => ({ requireAuth }))

describe('contrato HTTP do orçamento', () => {
  beforeEach(() => requireAuth.mockResolvedValue({ userId: 'user-a' }))

  it('valida ciclo e linhas', () => {
    expect(upsertBudgetCycleSchema.parse({ flexCents: 0 })).toEqual({ flexCents: 0 })
    expect(upsertBudgetCycleSchema.safeParse({}).success).toBe(false)
    expect(upsertBudgetCycleSchema.safeParse({ flexCents: -1 }).success).toBe(false)
    expect(upsertBudgetCycleSchema.safeParse({ userId: 'x', flexCents: 1 }).success).toBe(false)
    const line = { bucket: 'FLEX', label: 'Delivery', plannedCents: 100 }
    expect(createBudgetLineSchema.safeParse(line).success).toBe(true)
    expect(createBudgetLineSchema.safeParse({ ...line, label: '1'.repeat(11) }).success).toBe(false)
    expect(updateBudgetLineSchema.safeParse({}).success).toBe(false)
    expect(updateBudgetLineSchema.safeParse({ categoryId: null }).success).toBe(true)
  })

  it.each([
    ['BUDGET_INVALID_INPUT', 400],
    ['BUDGET_LINE_NOT_FOUND', 404],
    ['BUDGET_DUPLICATE_LINE', 409],
  ] as const)('mapeia %s para %i', (code, status) => {
    expect(mapBudgetErrorToHttp(new BudgetError(code, 'x')).status).toBe(status)
  })

  it('JSON inválido vira 400', async () => {
    const request = new Request('http://localhost/api/budget', { method: 'PUT', body: '{' })
    await expect(readJsonBody(request)).rejects.toMatchObject({ code: 'BUDGET_INVALID_INPUT' })
  })

  it('entrega userId e o dia de hoje ao handler', async () => {
    const response = await budgetRoute(async (ctx) => NextResponse.json(ctx))
    const body = await response.json()
    expect(body.userId).toBe('user-a')
    expect(body.today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('sem sessão responde 401 e erro inesperado não vaza detalhe', async () => {
    requireAuth.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'AuthError' }))
    const handler = vi.fn()
    expect((await budgetRoute(handler)).status).toBe(401)
    expect(handler).not.toHaveBeenCalled()

    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failed = await budgetRoute(async () => {
      throw new Error('detalhe interno')
    })
    expect(failed.status).toBe(500)
    expect(JSON.stringify(await failed.json())).not.toContain('detalhe interno')
    expect(spy).toHaveBeenCalled()
  })
})
