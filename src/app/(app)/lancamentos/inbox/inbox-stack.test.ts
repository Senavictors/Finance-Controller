import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { ReviewItem } from '@/server/modules/review/domain/queue'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }))
vi.mock('./actions', () => ({ resolveReviewAction: vi.fn(), snoozeReviewAction: vi.fn() }))

import { InboxStack } from './inbox-stack'

const item: ReviewItem = {
  id: 'sintetico-txn',
  date: '2030-01-05',
  amount: -1500,
  description: 'sintetico-padaria',
  rawDescription: null,
  accountId: 'a1',
  accountName: 'sintetico-conta',
  kind: 'EXPENSE',
  categoryId: null,
  categoryName: null,
  reasons: ['SEM_CATEGORIA'],
  suggestions: [],
  plannedMatches: [],
  duplicateIds: [],
}

const render = (items: ReviewItem[]) =>
  renderToStaticMarkup(createElement(InboxStack, { items, categories: [] }))

describe('InboxStack', () => {
  it('mostra o estado vazio', () => {
    expect(render([])).toContain('Inbox zero')
  })

  it('sem sugestão não oferece aceitar', () => {
    const html = render([item])
    expect(html).toContain('1 para revisar')
    expect(html).toContain('Escolher categoria')
    expect(html).toContain('Adiar')
    expect(html).not.toContain('Aceitar sugestão')
  })

  it('com sugestão mostra a explicação', () => {
    const html = render([
      {
        ...item,
        suggestions: [
          {
            categoryId: 'c1',
            categoryName: 'sintetico-mercado',
            source: 'RULE_USER',
            explanation: 'Regra: sintetico',
          },
        ],
      },
    ])
    expect(html).toContain('Aceitar sugestão')
    expect(html).toContain('Regra: sintetico')
  })
})
