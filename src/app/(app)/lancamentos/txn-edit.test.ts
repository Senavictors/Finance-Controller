import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TxnRow } from '@/components/insights/txn-row'
import { formatCentsToInput, parseMoneyToCents } from '@/lib/money'

import { updateTransactionSchema } from '@/server/modules/ledger/http/schemas'

import { apiErrorMessage, deleteTxn, patchTxn } from './txn-api'
import {
  buildPatch,
  categoryOptions,
  editRules,
  formFromDetail,
  NOTICE_CARD,
  NOTICE_RECONCILED,
  NOTICE_TRANSFER,
  type CategoryChoice,
  type EditableField,
  type TxnDetail,
} from './txn-edit'
import { TxnEditForm } from './txn-edit-form'

const txn = (over: Partial<TxnDetail> = {}): TxnDetail => ({
  id: 't1',
  kind: 'EXPENSE',
  status: 'CLEARED',
  amount: -4290,
  date: '2030-01-10',
  description: 'Padaria',
  categoryId: 'food',
  tags: [],
  transferId: null,
  statementId: null,
  refundOfId: null,
  ...over,
})

const enabled = (value: TxnDetail) =>
  (Object.entries(editRules(value).editable) as [EditableField, boolean][])
    .filter(([, on]) => on)
    .map(([field]) => field)

describe('editRules', () => {
  it('lançamento comum edita tudo e pode excluir', () => {
    expect(enabled(txn())).toEqual(['description', 'amount', 'category', 'date', 'status'])
    expect(editRules(txn())).toMatchObject({ canDelete: true, notices: [], showCategory: true })
  })

  it('transferência e pagamento de fatura: descrição, valor e data, sem categoria', () => {
    for (const kind of ['TRANSFER', 'CARD_PAYMENT'] as const) {
      const value = txn({ kind, transferId: 'p1', categoryId: null })
      expect(enabled(value)).toEqual(['description', 'amount', 'date'])
      expect(editRules(value)).toMatchObject({
        canDelete: true,
        showCategory: false,
        notices: [NOTICE_TRANSFER],
      })
    }
  })

  it('compra em fatura: só descrição e categoria, sem excluir', () => {
    const value = txn({ statementId: 's1' })
    expect(enabled(value)).toEqual(['description', 'category'])
    expect(editRules(value)).toMatchObject({ canDelete: false, notices: [NOTICE_CARD] })
  })

  it('conciliado: só categoria, sem excluir (mesmo em fatura)', () => {
    for (const value of [
      txn({ status: 'RECONCILED' }),
      txn({ status: 'RECONCILED', statementId: 's1' }),
    ]) {
      expect(enabled(value)).toEqual(['category'])
      expect(editRules(value).canDelete).toBe(false)
      expect(editRules(value).notices).toContain(NOTICE_RECONCILED)
    }
    expect(enabled(txn({ status: 'RECONCILED', kind: 'TRANSFER', transferId: 'p1' }))).toEqual([])
  })

  it('tarifa e juros editam valor; ajuste não; nenhum muda a situação', () => {
    for (const kind of ['FEE', 'INTEREST'] as const) {
      expect(enabled(txn({ kind }))).toEqual(['description', 'amount', 'category', 'date'])
    }
    expect(enabled(txn({ kind: 'ADJUSTMENT' }))).toEqual(['description', 'category', 'date'])
  })
})

describe('buildPatch', () => {
  it('nada mudou: body nulo', () => {
    expect(buildPatch(txn(), formFromDetail(txn()))).toEqual({ ok: true, body: null })
  })

  it('manda só o que mudou, com valor em módulo e "Sem categoria" como null', () => {
    const form = { ...formFromDetail(txn()), amountCents: 5000, categoryId: null }
    expect(buildPatch(txn(), form)).toEqual({
      ok: true,
      body: { amount: 5000, categoryId: null },
    })
    const other = {
      ...formFromDetail(txn()),
      description: '  Mercado ',
      date: '2030-02-01',
      status: 'PENDING' as const,
    }
    expect(buildPatch(txn(), other)).toEqual({
      ok: true,
      body: { description: 'Mercado', date: '2030-02-01', status: 'PENDING' },
    })
  })

  it('ignora campos que não podem ser editados', () => {
    const value = txn({ statementId: 's1' })
    const form = {
      ...formFromDetail(value),
      amountCents: 1,
      date: '2031-01-01',
      status: 'PLANNED' as const,
    }
    expect(buildPatch(value, form)).toEqual({ ok: true, body: null })
  })

  it('valida descrição, valor e data', () => {
    const form = { ...formFromDetail(txn()), description: ' ', amountCents: 0, date: '' }
    const result = buildPatch(txn(), form)
    expect(result.ok).toBe(false)
    expect(!result.ok && Object.keys(result.errors)).toEqual(['description', 'amount', 'date'])
  })

  it('valor inicial e digitação comum viram os centavos certos', () => {
    expect(parseMoneyToCents(formatCentsToInput(125000))).toBe(125000)
    expect(parseMoneyToCents('1250,00')).toBe(125000)
    expect(parseMoneyToCents('42,90')).toBe(4290)
  })
})

const tree: CategoryChoice[] = [
  {
    id: 'food',
    name: 'Alimentação',
    type: 'EXPENSE',
    children: [{ id: 'bakery', name: 'Padaria', type: 'EXPENSE', children: [] }],
  },
  { id: 'salary', name: 'Salário', type: 'INCOME', children: [] },
]

describe('categoryOptions', () => {
  const ids = (value: TxnDetail) => categoryOptions(tree, value).map((option) => option.id)

  it('segue o sentido do lançamento e mostra a filha com o pai', () => {
    expect(ids(txn())).toEqual(['food', 'bakery'])
    expect(categoryOptions(tree, txn())[1]?.label).toBe('Alimentação › Padaria')
    expect(ids(txn({ kind: 'INCOME', amount: 100, categoryId: null }))).toEqual(['salary'])
  })

  it('estorno usa categorias de despesa', () => {
    const value = txn({ kind: 'ADJUSTMENT', amount: 100, tags: ['estorno'] })
    expect(ids(value)).toEqual(['food', 'bakery'])
  })

  it('não perde a categoria atual (arquivada ou de outro tipo)', () => {
    expect(categoryOptions(tree, txn({ categoryId: 'old' }))[0]).toEqual({
      id: 'old',
      label: 'Categoria atual',
    })
    expect(ids(txn({ categoryId: 'salary' }))[0]).toBe('salary')
  })
})

describe('apiErrorMessage', () => {
  it('mantém a mensagem do domínio e traduz o resto', () => {
    expect(apiErrorMessage(409, { error: 'Lançamento conciliado.' })).toBe('Lançamento conciliado.')
    expect(apiErrorMessage(401, { error: 'Unauthorized' })).toMatch(/sessão/i)
    expect(apiErrorMessage(500, { error: 'Internal server error' })).toMatch(/Tente novamente/)
    expect(
      apiErrorMessage(400, {
        error: 'Validation failed',
        code: 'VALIDATION_FAILED',
        details: { description: ['Descrição obrigatória'] },
      }),
    ).toBe('Descrição obrigatória')
  })
})

describe('render (SSR)', () => {
  const form = (value: TxnDetail) =>
    renderToStaticMarkup(
      createElement(TxnEditForm, {
        txn: value,
        categories: tree,
        save: async () => ({ ok: true as const, data: null }),
        onSaved: () => {},
        onClose: () => {},
        onDelete: () => {},
      }),
    )
  const tag = (html: string, name: string) =>
    html.match(new RegExp(`<(?:input|select)[^>]*name="${name}"[^>]*>`))?.[0] ?? ''

  it('compra no cartão: valor e data desabilitados, com aviso', () => {
    const html = form(txn({ statementId: 's1' }))
    expect(html).toContain(NOTICE_CARD)
    expect(tag(html, 'amount')).toContain('disabled=""')
    expect(tag(html, 'date')).toContain('disabled=""')
    expect(tag(html, 'description')).not.toContain('disabled=""')
    expect(tag(html, 'categoryId')).not.toContain('disabled=""')
  })

  it('campos não reduzem a fonte abaixo de 16px (zoom do iOS)', () => {
    const html = form(txn())
    for (const name of ['description', 'categoryId', 'date']) {
      expect(tag(html, name)).not.toContain('fc-text-')
    }
  })

  it('a linha só vira botão quando recebe onPress', () => {
    const line = {
      id: 'l1',
      date: '2030-01-10',
      description: 'Padaria',
      amount: -1000,
      category: null,
      colorKey: null,
      icon: null,
      account: 'Conta Teste',
      status: 'CLEARED' as const,
    }
    expect(renderToStaticMarkup(createElement(TxnRow, { line }))).not.toContain('<button')
    expect(renderToStaticMarkup(createElement(TxnRow, { line, onPress: () => {} }))).toContain(
      '<button',
    )
  })
})

describe('corpo do PATCH contra o schema da API', () => {
  it('o maior patch possível de cada caso passa no schema estrito', () => {
    const cases = [
      txn(),
      txn({ kind: 'FEE' }),
      txn({ kind: 'ADJUSTMENT' }),
      txn({ kind: 'TRANSFER', transferId: 'p1', categoryId: null }),
      txn({ statementId: 's1' }),
      txn({ status: 'RECONCILED' }),
    ]
    for (const value of cases) {
      const result = buildPatch(value, {
        description: 'Outra',
        amountCents: 100,
        categoryId: 'bakery',
        date: '2030-03-31',
        status: 'PENDING',
      })
      expect(result.ok && result.body).toBeTruthy()
      expect(updateTransactionSchema.safeParse(result.ok && result.body).success).toBe(true)
    }
  })
})

describe('chamadas da API', () => {
  const respond = (status: number, body: unknown = {}) => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify(body), { status }),
    )
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }
  afterEach(() => vi.unstubAllGlobals())

  it('DELETE usa keepalive e trata 404 como já excluído', async () => {
    const fetchMock = respond(404)
    await expect(deleteTxn('a/b')).resolves.toEqual({ ok: true, data: null })
    expect(fetchMock).toHaveBeenCalledWith('/api/transactions/a%2Fb', {
      method: 'DELETE',
      keepalive: true,
    })
  })

  it('DELETE recusado e falta de rede viram erro em pt-BR', async () => {
    respond(409, { error: 'Lançamento conciliado.' })
    await expect(deleteTxn('a')).resolves.toEqual({ ok: false, error: 'Lançamento conciliado.' })
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline')
    })
    await expect(patchTxn('a', { amount: 1 })).resolves.toMatchObject({
      ok: false,
      error: expect.stringMatching(/conexão/i),
    })
  })
})
