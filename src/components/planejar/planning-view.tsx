'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import { callApi, type ApiResult } from '@/app/(app)/mais/contas/api-client'
import { Banner, toast } from '@/components/fc'
import { ScreenHeader } from '@/components/shell'
import type { PlanSeries, PlanView } from '@/server/modules/budget'
import type { GoalView } from '@/server/modules/goals'

import { BudgetSection } from './budget-section'
import { DebtsSection } from './debts-section'
import { FlexSheet } from './flex-sheet'
import { ContributionSheet, GoalSheet } from './goal-sheets'
import { GoalsSection } from './goals-section'
import { IncomeSection } from './income-section'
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
export function PlanningView({ plan }: { plan: PlanView }) {
  const router = useRouter()
  const [flexOpen, setFlexOpen] = useState(false)
  const [recurringOpen, setRecurringOpen] = useState(false)
  const [goalOpen, setGoalOpen] = useState(false)
  const [contributing, setContributing] = useState<GoalView | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [busyFlex, setBusyFlex] = useState(false)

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

  async function saveFlex(values: { flexCents: number; cushionCents?: number }) {
    const previous = plan.flex && {
      flexCents: plan.flex.flexCents,
      cushionCents: plan.flex.cushionCents,
    }
    setBusyFlex(true)
    const result = await callApi('PUT', '/api/budget', values)
    setBusyFlex(false)
    if (!result.ok) {
      toast({ message: result.error, tone: 'error' })
      return false
    }
    done('Flex salvo.', previous ? () => callApi('PUT', '/api/budget', previous) : undefined)
    return true
  }

  async function createRecurring(body: Record<string, unknown>) {
    const result = await callApi('POST', '/api/recurring', body)
    if (!result.ok) return result.error
    const id = idOf(result, 'series')
    done('Recorrência criada.', id ? () => callApi('DELETE', `/api/recurring/${id}`) : undefined)
    return null
  }

  async function deactivate(series: PlanSeries) {
    setBusyId(series.id)
    const url = `/api/recurring/${series.id}`
    const result = await callApi('DELETE', url)
    setBusyId(null)
    if (!result.ok) return toast({ message: result.error, tone: 'error' })
    done('Recorrência desativada.', () => callApi('PATCH', url, { isActive: true }))
  }

  async function createGoal(body: Record<string, unknown>) {
    const result = await callApi('POST', '/api/goals', body)
    if (!result.ok) return result.error
    const id = idOf(result, 'goal')
    done('Meta criada.', id ? () => callApi('DELETE', `/api/goals/${id}`) : undefined)
    return null
  }

  async function contribute(goal: GoalView, amountCents: number) {
    const url = `/api/goals/${goal.id}/contributions`
    const result = await callApi('POST', url, { amountCents })
    if (!result.ok) return result.error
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

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        <BudgetSection
          plan={plan}
          busy={busyFlex}
          onEdit={() => setFlexOpen(true)}
          onUseSuggestion={(flexCents) => void saveFlex({ flexCents })}
        />
        <IncomeSection plan={plan} />
        <RecurringSection
          plan={plan}
          busyId={busyId}
          onCreate={() => setRecurringOpen(true)}
          onDeactivate={deactivate}
        />
        <GoalsSection
          plan={plan}
          onCreate={() => setGoalOpen(true)}
          onContribute={setContributing}
        />
        <DebtsSection plan={plan} />
        <LivingCostSection plan={plan} />
      </div>

      <FlexSheet
        open={flexOpen}
        onOpenChange={setFlexOpen}
        flexCents={plan.flex?.flexCents ?? 0}
        cushionCents={plan.flex?.cushionCents ?? 0}
        onSave={saveFlex}
      />
      <RecurringSheet
        open={recurringOpen}
        onOpenChange={setRecurringOpen}
        plan={plan}
        onSave={createRecurring}
      />
      <GoalSheet
        open={goalOpen}
        onOpenChange={setGoalOpen}
        debts={plan.debts.items}
        onSave={createGoal}
      />
      <ContributionSheet
        goal={contributing}
        onClose={() => setContributing(null)}
        onSave={contribute}
      />
    </>
  )
}
