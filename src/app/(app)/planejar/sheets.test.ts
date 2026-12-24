import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ConfirmBody } from '@/components/planejar/confirm-sheet'
import { FlexForm } from '@/components/planejar/flex-sheet'
import { buildGoalPatch } from '@/components/planejar/goal-patch'
import { GoalForm, PurchaseForm, ReorderForm } from '@/components/planejar/goal-sheets'
import { GoalsSection } from '@/components/planejar/goals-section'
import { LineForm } from '@/components/planejar/line-sheet'
import { LinesSection } from '@/components/planejar/lines-section'
import { buildSeriesPatch, formFromSeries } from '@/components/planejar/recurring-form'
import { RecurringSection } from '@/components/planejar/recurring-section'
import { RecurringForm } from '@/components/planejar/recurring-sheet'
import type { BudgetLineView, PlanView } from '@/server/modules/budget'
import type { GoalView } from '@/server/modules/goals'
import { updateGoalSchema } from '@/server/modules/goals/http/schemas'
import type { SeriesView } from '@/server/modules/recurring'
import { updateSeriesSchema } from '@/server/modules/recurring/http/schemas'

const save = async () => null
const noop = () => {}

// Dados fictícios.
const series: SeriesView = {
  id: 'sintetico-serie',
  kind: 'BILL',
  name: 'sintetico-internet',
  accountId: 'sintetico-conta',
  toAccountId: null,
  categoryId: 'sintetico-cat',
  merchantId: null,
  amount: -10_000,
  amountTolerancePct: 10,
  dayTolerance: 3,
  rrule: 'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1',
  dtstart: '2026-01-31',
  until: null,
  autoConfirm: false,
  isActive: true,
  materializedUntil: null,
  incomeRuleId: null,
  loanId: null,
  createdAt: new Date('2026-01-01T12:00:00Z'),
  updatedAt: new Date('2026-01-01T12:00:00Z'),
  nextDate: '2026-12-31',
}

const goal = (overrides: Partial<GoalView> = {}): GoalView => ({
  id: 'sintetico-meta',
  kind: 'PRIORITY',
  name: 'sintetico-notebook',
  status: 'ACTIVE',
  targetCents: 300_000,
  savedCents: 0,
  targetDate: '2027-06-01',
  priority: 1,
  accountId: null,
  loanId: null,
  categoryId: null,
  notes: null,
  reached: false,
  purchased: false,
  loanMissing: false,
  progress: {
    goalId: 'sintetico-meta',
    percent: 0,
    remainingCents: 300_000,
    monthlyNeededCents: null,
    etaDate: null,
    onTrack: null,
  },
  ...overrides,
})

const line: BudgetLineView = {
  id: 'inherited:sintetico-linha',
  cycleId: 'sintetico-ciclo',
  bucket: 'NON_MONTHLY',
  categoryId: 'sintetico-cat',
  label: 'sintetico-ipva',
  plannedCents: 120_000,
  cyclePlannedCents: 10_000,
}

const plan = {
  today: '2026-12-10',
  accounts: [
    { id: 'sintetico-conta', name: 'sintetico-banco', type: 'CHECKING' },
    { id: 'sintetico-cartao', name: 'sintetico-cartao', type: 'CREDIT_CARD' },
  ],
  categories: [{ id: 'sintetico-cat', name: 'sintetico-casa', type: 'EXPENSE' }],
  goals: [goal(), goal({ id: 'w', kind: 'WISH', name: 'sintetico-desejo' })],
  series: [],
  outstanding: [],
  fixedCents: 0,
  unavailable: [],
} as unknown as PlanView

const html = <P extends object>(component: (props: P) => unknown, props: P) =>
  renderToStaticMarkup(
    createElement(component as React.FC<P>, props as ComponentProps<React.FC<P>>),
  )

describe('edição de série', () => {
  it('lê a regra gravada e não envia nada sem mudança', () => {
    const form = formFromSeries(series)
    expect(form).toMatchObject({ frequency: 'MONTHLY_DAY', dayOfMonth: '31' })
    expect(buildSeriesPatch(series, form)).toEqual({ ok: true, patch: {}, previous: {} })
  })

  it('envia só o que mudou, aceito pelo schema, com os valores anteriores', () => {
    const result = buildSeriesPatch(series, {
      ...formFromSeries(series),
      amountCents: 12_000,
      categoryId: '',
    })
    expect(result).toEqual({
      ok: true,
      patch: { amount: 12_000, categoryId: null },
      previous: { amount: 10_000, categoryId: 'sintetico-cat' },
    })
    expect(result.ok && updateSeriesSchema.safeParse(result.patch).success).toBe(true)
  })

  it('mudar a data leva a regra junto', () => {
    const yearly = { ...series, rrule: 'FREQ=YEARLY', dtstart: '2026-03-10' }
    const result = buildSeriesPatch(yearly, {
      ...formFromSeries(yearly),
      dtstart: '2026-04-10',
    })
    expect(result.ok && result.patch).toEqual({ dtstart: '2026-04-10', rrule: 'FREQ=YEARLY' })
  })

  it('regra que o formulário não representa fica como está', () => {
    const odd = { ...series, rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO' }
    const form = formFromSeries(odd)
    expect(form.frequency).toBe('CUSTOM')
    const result = buildSeriesPatch(odd, { ...form, name: 'sintetico-novo' })
    expect(result.ok && result.patch).toEqual({ name: 'sintetico-novo' })
    expect(html(RecurringForm, { plan, series: odd, onSave: save, onUpdate: save })).toContain(
      'Regra atual',
    )
  })

  it('formulário preenchido, sem troca de tipo', () => {
    const out = html(RecurringForm, { plan, series, onSave: save, onUpdate: save })
    expect(out).toContain('value="sintetico-internet"')
    expect(out).toContain('value="31"')
    expect(out).not.toContain('Assinatura')
  })

  it('lista oferece reativar as desativadas', () => {
    const out = html(RecurringSection, {
      plan,
      allSeries: [{ ...series, isActive: false }],
      busyId: null,
      onCreate: noop,
      onEdit: noop,
      onDeactivate: noop,
      onReactivate: noop,
    })
    expect(out).toContain('aria-label="Reativar sintetico-internet"')
  })
})

describe('metas', () => {
  it('patch só com o que mudou; limpar a data envia null', () => {
    const { patch, previous } = buildGoalPatch(goal(), {
      name: 'sintetico-notebook',
      targetCents: 350_000,
      targetDate: '',
      loanId: '',
    })
    expect(patch).toEqual({ targetCents: 350_000, targetDate: null })
    expect(previous).toEqual({ targetCents: 300_000, targetDate: '2027-06-01' })
    expect(updateGoalSchema.safeParse(patch).success).toBe(true)
  })

  it('formulários de edição, compra e ordem', () => {
    const edit = html(GoalForm, { goal: goal(), debts: [], onSave: save, onUpdate: save })
    expect(edit).toContain('value="sintetico-notebook"')
    expect(edit).not.toContain('Tipo de meta')

    const buy = html(PurchaseForm, {
      goal: goal({ kind: 'WISH' }),
      today: plan.today,
      accounts: plan.accounts,
      categories: plan.categories,
      onSave: save,
    })
    expect(buy).toContain('Conta ou cartão')
    expect(buy).toContain('max="2026-12-10"')

    const order = html(ReorderForm, {
      goals: [goal(), goal({ id: 'b', name: 'sintetico-b' })],
      onSave: save,
    })
    expect(order).toContain('aria-label="Subir sintetico-b"')
    expect(order).toContain('Salvar ordem')
  })

  it('cards oferecem editar, arquivar e comprar o desejo', () => {
    const out = html(GoalsSection, {
      plan,
      onCreate: noop,
      onReorder: noop,
      onContribute: noop,
      onEdit: noop,
      onArchive: noop,
      onPurchase: noop,
    })
    expect(out).toContain('aria-label="Editar sintetico-notebook"')
    expect(out).toContain('aria-label="Arquivar sintetico-desejo"')
    expect(out.match(/>Comprar</g)).toHaveLength(1)
    // Uma só prioridade ativa: nada a reordenar.
    expect(out).not.toContain('Reordenar prioridades')
  })
})

describe('linhas, flex e confirmação', () => {
  it('linha nova nasce fixa e a edição mostra o valor anual', () => {
    const props = { lines: [line], categories: plan.categories, onSave: save }
    const created = html(LineForm, { ...props, line: null })
    expect(created).toContain('Valor no ciclo')
    // Categoria já usada por outra linha não é oferecida.
    expect(created).not.toContain('sintetico-casa')
    const edited = html(LineForm, { ...props, line })
    expect(edited).toContain('Valor por ano')
    expect(edited).toContain('sintetico-casa')
  })

  it('lista de linhas tem editar e remover', () => {
    const out = html(LinesSection, {
      budget: { lines: [line] } as never,
      onCreate: noop,
      onEdit: noop,
      onRemove: noop,
    })
    expect(out).toContain('aria-label="Remover sintetico-ipva"')
    expect(out).toContain('no ciclo')
  })

  it('flex tem colchão e renda esperada', () => {
    const out = html(FlexForm, {
      flexCents: 90_000,
      cushionCents: 5_000,
      expectedIncomeCents: null,
      onSave: async () => true,
    })
    expect(out).toContain('Colchão')
    expect(out).toContain('Renda esperada')
  })

  it('confirmação em dois passos', () => {
    const out = html(ConfirmBody, {
      confirmation: {
        title: 'Remover?',
        description: 'sintetico-efeito',
        confirmLabel: 'Remover',
        run: save,
      },
      onClose: noop,
    })
    expect(out).toContain('sintetico-efeito')
    expect(out).toContain('Cancelar')
  })
})
