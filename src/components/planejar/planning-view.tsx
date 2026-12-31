'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'

import { callApi, type ApiResult } from '@/app/(app)/mais/contas/api-client'
import { Banner, toast } from '@/components/fc'
import { usePrivacy } from '@/components/fc/privacy/privacy-provider'
import { shouldCelebrate } from '@/server/modules/ritual/domain/celebrate'
import { ScreenHeader } from '@/components/shell'
import type { BudgetCycleView, BudgetLineView, PlanSeries, PlanView } from '@/server/modules/budget'
import type { GoalView } from '@/server/modules/goals'
import type { SeriesView } from '@/server/modules/recurring'

import { BudgetSection } from './budget-section'
import type { CategoryParents } from './category-parents'
import { DebtsSection } from './debts-section'
import { ConfirmSheet, type Confirmation } from './confirm-sheet'
import { FlexSheet, type FlexValues } from './flex-sheet'
import { ContributionSheet, GoalSheet, PurchaseSheet, ReorderSheet } from './goal-sheets'
import { activePriorities, GoalsSection } from './goals-section'
import { IncomeSection } from './income-section'
import { LineSheet, type LineBody } from './line-sheet'
import { LinesSection } from './lines-section'
import { LivingCostSection } from './living-cost-section'
import { RecurringSection } from './recurring-section'
import { RecurringSheet } from './recurring-sheet'
import { SOURCE_LABEL } from './ui'

const idOf = (result: ApiResult, key: string) =>
  result.ok ? (result.data[key] as { id?: string } | undefined)?.id : undefined

/**
 * Tela Planejar. Os números chegam prontos do servidor (`PlanView`); as mutações passam pelas
 * rotas de orçamento, recorrência e metas, com Desfazer, e a página é recarregada.
 */
export function PlanningView({
  plan,
  series,
  budget,
  categoryParents = {},
}: {
  plan: PlanView
  /** Todas as séries (ativas e desativadas). */
  series: SeriesView[]
  /** Linhas e renda esperada do ciclo; `null` quando a leitura falhou. */
  budget: BudgetCycleView | null
  categoryParents?: CategoryParents | null
}) {
  const router = useRouter()
  const [flexOpen, setFlexOpen] = useState(false)
  const [recurringOpen, setRecurringOpen] = useState(false)
  const [goalOpen, setGoalOpen] = useState(false)
  const [contributing, setContributing] = useState<GoalView | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [busyFlex, setBusyFlex] = useState(false)
  const [editingSeries, setEditingSeries] = useState<SeriesView | null>(null)
  const [editingGoal, setEditingGoal] = useState<GoalView | null>(null)
  const [purchasing, setPurchasing] = useState<GoalView | null>(null)
  const [reorderOpen, setReorderOpen] = useState(false)
  const [lineOpen, setLineOpen] = useState(false)
  const [editingLine, setEditingLine] = useState<BudgetLineView | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)

  // Meta que passa a 100% nesta sessão: um aviso discreto (sem `celebratedAt` no schema).
  const { celebrations } = usePrivacy()
  const percents = useRef(new Map(plan.goals.map((goal) => [goal.id, goal.progress.percent])))
  const celebrated = useRef(new Set<string>())
  useEffect(() => {
    for (const goal of plan.goals) {
      const before = percents.current.get(goal.id)
      const after = goal.progress.percent
      const done = celebrated.current.has(goal.id)
      if (celebrations && before !== undefined) {
        if (shouldCelebrate('GOAL_REACHED', before, after, done)) {
          celebrated.current.add(goal.id)
          toast({ tone: 'success', message: `Meta alcançada: ${goal.name}` })
        }
      }
      percents.current.set(goal.id, after)
    }
  }, [plan.goals, celebrations])

  /** Toast com Desfazer e recarga dos dados. */
  function done(message: string, undo?: () => Promise<ApiResult>) {
    toast({
      message,
      tone: 'success',
      action: undo && {
        label: 'Desfazer',
        onPress: () => {
          void undo().then((result) => {
            if (!result.ok) toast({ message: result.error, tone: 'error' })
            router.refresh()
          })
        },
      },
    })
    router.refresh()
  }

  /** Chama a rota e, no sucesso, avisa e recarrega. Devolve o erro da API ou `null`. */
  async function mutate(
    request: () => Promise<ApiResult>,
    message: string,
    undo?: (result: ApiResult) => Promise<ApiResult>,
  ) {
    const result = await request()
    if (!result.ok) return result
    done(message, undo && (() => undo(result)))
    return null
  }

  async function saveFlex(values: FlexValues) {
    const previous = plan.flex && {
      flexCents: plan.flex.flexCents,
      cushionCents: plan.flex.cushionCents,
      ...(values.expectedIncomeCents !== undefined
        ? { expectedIncomeCents: budget?.expectedIncomeCents ?? null }
        : {}),
    }
    setBusyFlex(true)
    const result = await callApi('PUT', '/api/budget', values)
    setBusyFlex(false)
    if (!result.ok) return result
    done('Flex salvo.', previous ? () => callApi('PUT', '/api/budget', previous) : undefined)
    return null
  }

  async function createRecurring(body: Record<string, unknown>) {
    const result = await callApi('POST', '/api/recurring', body)
    if (!result.ok) return result
    const id = idOf(result, 'series')
    done('Recorrência criada.', id ? () => callApi('DELETE', `/api/recurring/${id}`) : undefined)
    return null
  }

  async function updateRecurring(
    target: SeriesView,
    patch: Record<string, unknown>,
    previous: Record<string, unknown>,
  ) {
    if (Object.keys(patch).length === 0) return null
    const url = `/api/recurring/${target.id}`
    return mutate(
      () => callApi('PATCH', url, patch),
      'Recorrência salva.',
      () => callApi('PATCH', url, previous),
    )
  }

  function askDeactivate(target: PlanSeries) {
    const url = `/api/recurring/${target.id}`
    setConfirmation({
      title: `Desativar ${target.name}?`,
      description: 'Os previstos futuros são apagados. O histórico continua.',
      confirmLabel: 'Desativar',
      run: () =>
        mutate(
          () => callApi('DELETE', url),
          'Recorrência desativada.',
          () => callApi('PATCH', url, { isActive: true }),
        ),
    })
  }

  async function reactivate(target: SeriesView) {
    const url = `/api/recurring/${target.id}`
    setBusyId(target.id)
    const error = await mutate(
      () => callApi('PATCH', url, { isActive: true }),
      'Recorrência reativada.',
      () => callApi('DELETE', url),
    )
    setBusyId(null)
    if (error) toast({ message: error.error, tone: 'error' })
  }

  async function updateGoal(
    goal: GoalView,
    patch: Record<string, unknown>,
    previous: Record<string, unknown>,
  ) {
    if (Object.keys(patch).length === 0) return null
    const url = `/api/goals/${goal.id}`
    return mutate(
      () => callApi('PATCH', url, patch),
      'Meta salva.',
      Object.keys(previous).length > 0 ? () => callApi('PATCH', url, previous) : undefined,
    )
  }

  function askArchive(goal: GoalView) {
    setConfirmation({
      title: `Arquivar ${goal.name}?`,
      description: 'A meta sai da lista e não dá para reativar por aqui.',
      confirmLabel: 'Arquivar',
      run: () => mutate(() => callApi('DELETE', `/api/goals/${goal.id}`), 'Meta arquivada.'),
    })
  }

  const buyWish = (goal: GoalView, body: Record<string, unknown>) =>
    mutate(() => callApi('POST', `/api/goals/${goal.id}/purchase`, body), 'Compra lançada.')

  const reorder = (orderedIds: string[], previous: string[]) =>
    mutate(
      () => callApi('POST', '/api/goals/reorder', { orderedIds }),
      'Ordem salva.',
      () => callApi('POST', '/api/goals/reorder', { orderedIds: previous }),
    )

  function saveLine(line: BudgetLineView | null, body: LineBody) {
    if (!line) {
      return mutate(
        () => callApi('POST', '/api/budget/lines', body),
        'Linha criada.',
        (result) => callApi('DELETE', `/api/budget/lines/${idOf(result, 'line')}`),
      )
    }
    const { bucket, categoryId, label, plannedCents } = line
    // Linha herdada ganha id novo ao ser gravada: o Desfazer usa o id devolvido.
    return mutate(
      () => callApi('PATCH', `/api/budget/lines/${line.id}`, body),
      'Linha salva.',
      (result) =>
        callApi('PATCH', `/api/budget/lines/${idOf(result, 'line')}`, {
          bucket,
          categoryId,
          label,
          plannedCents,
        }),
    )
  }

  function askRemove(line: BudgetLineView) {
    const { bucket, categoryId, label, plannedCents } = line
    setConfirmation({
      title: `Remover ${label}?`,
      description: 'A linha sai deste ciclo. A categoria volta a contar no Flex.',
      confirmLabel: 'Remover',
      run: () =>
        mutate(
          () => callApi('DELETE', `/api/budget/lines/${line.id}`),
          'Linha removida.',
          () => callApi('POST', '/api/budget/lines', { bucket, categoryId, label, plannedCents }),
        ),
    })
  }

  async function createGoal(body: Record<string, unknown>) {
    const result = await callApi('POST', '/api/goals', body)
    if (!result.ok) return result
    const id = idOf(result, 'goal')
    done('Meta criada.', id ? () => callApi('DELETE', `/api/goals/${id}`) : undefined)
    return null
  }

  async function contribute(goal: GoalView, amountCents: number) {
    const url = `/api/goals/${goal.id}/contributions`
    const result = await callApi('POST', url, { amountCents })
    if (!result.ok) return result
    done('Aporte registrado.', () => callApi('POST', url, { amountCents: -amountCents }))
    return null
  }

  return (
    <>
      <ScreenHeader title="Planejar" />

      {plan.unavailable.length > 0 ? (
        <Banner tone="pend" title="Alguns dados não carregaram" className="mb-4">
          {plan.unavailable.map((source) => SOURCE_LABEL[source]).join(', ')}. Os totais podem estar
          incompletos.
        </Banner>
      ) : null}

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:block lg:columns-2 lg:[&>*]:mb-6 lg:[&>*]:break-inside-avoid">
        <BudgetSection
          plan={plan}
          categoryParents={categoryParents}
          busy={busyFlex}
          onEdit={() => setFlexOpen(true)}
          onUseSuggestion={(flexCents) =>
            void saveFlex({ flexCents }).then((error) => {
              if (error) toast({ message: error.error, tone: 'error' })
            })
          }
        />
        <LinesSection
          budget={budget}
          onCreate={() => {
            setEditingLine(null)
            setLineOpen(true)
          }}
          onEdit={(line) => {
            setEditingLine(line)
            setLineOpen(true)
          }}
          onRemove={askRemove}
        />
        <IncomeSection plan={plan} />
        <RecurringSection
          plan={plan}
          allSeries={series}
          busyId={busyId}
          onCreate={() => {
            setEditingSeries(null)
            setRecurringOpen(true)
          }}
          onEdit={(target) => {
            setEditingSeries(target)
            setRecurringOpen(true)
          }}
          onDeactivate={askDeactivate}
          onReactivate={(target) => void reactivate(target)}
        />
        <GoalsSection
          plan={plan}
          onCreate={() => {
            setEditingGoal(null)
            setGoalOpen(true)
          }}
          onEdit={(goal) => {
            setEditingGoal(goal)
            setGoalOpen(true)
          }}
          onContribute={setContributing}
          onPurchase={setPurchasing}
          onArchive={askArchive}
          onReorder={() => setReorderOpen(true)}
        />
        <DebtsSection plan={plan} />
        <LivingCostSection plan={plan} />
      </div>

      <FlexSheet
        open={flexOpen}
        onOpenChange={setFlexOpen}
        flexCents={plan.flex?.flexCents ?? 0}
        cushionCents={plan.flex?.cushionCents ?? 0}
        expectedIncomeCents={budget?.expectedIncomeCents ?? null}
        onSave={saveFlex}
      />
      <RecurringSheet
        open={recurringOpen}
        onOpenChange={setRecurringOpen}
        plan={plan}
        series={editingSeries}
        onSave={createRecurring}
        onUpdate={updateRecurring}
      />
      <GoalSheet
        open={goalOpen}
        onOpenChange={setGoalOpen}
        debts={plan.debts.items}
        goal={editingGoal}
        onSave={createGoal}
        onUpdate={updateGoal}
      />
      <ContributionSheet
        goal={contributing}
        onClose={() => setContributing(null)}
        onSave={contribute}
      />
      <PurchaseSheet
        goal={purchasing}
        onClose={() => setPurchasing(null)}
        today={plan.today}
        accounts={plan.accounts}
        categories={plan.categories}
        onSave={buyWish}
      />
      <ReorderSheet
        open={reorderOpen}
        onOpenChange={setReorderOpen}
        goals={activePriorities(plan.goals)}
        onSave={reorder}
      />
      <LineSheet
        open={lineOpen}
        onOpenChange={setLineOpen}
        line={editingLine}
        lines={budget?.lines ?? []}
        categories={plan.categories}
        categoryParents={categoryParents}
        onSave={saveLine}
      />
      <ConfirmSheet confirmation={confirmation} onClose={() => setConfirmation(null)} />
    </>
  )
}
