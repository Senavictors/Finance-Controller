'use client'

import { useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'

import { Button, Chip, Field, IconButton, ListRow, MoneyField, Sheet } from '@/components/fc'
import type { PlanView } from '@/server/modules/budget'
import type { GoalKind, GoalView } from '@/server/modules/goals'

import { ErrorBanner, useSubmit } from './form-kit'
import { buildGoalPatch } from './goal-patch'
import { GOAL_KIND_LABEL, INPUT_CLASS } from './ui'

const KINDS: GoalKind[] = ['RESERVE', 'PRIORITY', 'WISH', 'DEBT_PAYOFF']

export type SaveGoal = (
  goal: GoalView,
  patch: Record<string, unknown>,
  previous: Record<string, unknown>,
) => Promise<string | null>

export function GoalSheet({
  open,
  onOpenChange,
  debts,
  goal = null,
  onSave,
  onUpdate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  debts: PlanView['debts']['items']
  /** Presente: edita a meta; ausente: cria. */
  goal?: GoalView | null
  onSave: (body: Record<string, unknown>) => Promise<string | null>
  onUpdate: SaveGoal
}) {
  const close = (error: string | null) => {
    if (error === null) onOpenChange(false)
    return error
  }
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={goal ? 'Editar meta' : 'Nova meta'}
      snap="tall"
    >
      <GoalForm
        key={goal?.id ?? 'new'}
        goal={goal}
        debts={debts.filter((debt) => debt.linkable)}
        onSave={async (body) => close(await onSave(body))}
        onUpdate={async (...args) => close(await onUpdate(...args))}
      />
    </Sheet>
  )
}

export function GoalForm({
  goal = null,
  debts,
  onSave,
  onUpdate,
}: {
  goal?: GoalView | null
  debts: PlanView['debts']['items']
  onSave: (body: Record<string, unknown>) => Promise<string | null>
  onUpdate: SaveGoal
}) {
  const [kind, setKind] = useState<GoalKind>(goal?.kind ?? 'RESERVE')
  const [name, setName] = useState(goal?.name ?? '')
  const [targetCents, setTargetCents] = useState(goal?.targetCents ?? 0)
  const [targetDate, setTargetDate] = useState(goal?.targetDate ?? '')
  const [loanId, setLoanId] = useState(goal?.loanId ?? '')
  const { saving, message, setMessage, submit } = useSubmit()
  const payoff = kind === 'DEBT_PAYOFF'

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!name.trim()) return setMessage('Informe o nome.')
        if (payoff && !loanId) return setMessage('Escolha a dívida.')
        if (!payoff && targetCents <= 0) return setMessage('Informe o valor da meta.')
        if (goal) {
          const form = { name, targetCents, targetDate, loanId }
          const { patch, previous } = buildGoalPatch(goal, form)
          void submit(() => onUpdate(goal, patch, previous))
          return
        }
        void submit(() =>
          onSave({
            kind,
            name: name.trim(),
            ...(payoff ? { loanId } : { targetCents }),
            ...(targetDate ? { targetDate } : {}),
          }),
        )
      }}
    >
      <ErrorBanner message={message} />
      {goal ? null : (
        <div role="group" aria-label="Tipo de meta" className="flex flex-wrap gap-2">
          {KINDS.map((option) => (
            <Chip key={option} selected={kind === option} onPress={() => setKind(option)}>
              {GOAL_KIND_LABEL[option]}
            </Chip>
          ))}
        </div>
      )}
      <Field label="Nome">
        {(control) => (
          <input
            {...control}
            type="text"
            autoComplete="off"
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            placeholder="Ex.: Reserva de emergência"
            className={INPUT_CLASS}
          />
        )}
      </Field>
      {payoff ? (
        <Field label="Dívida" hint={debts.length ? undefined : 'Nenhum contrato parcelado aberto.'}>
          {(control) => (
            <select
              {...control}
              value={loanId}
              onChange={(event) => setLoanId(event.currentTarget.value)}
              className={INPUT_CLASS}
            >
              <option value="">Escolha</option>
              {goal?.loanId && !debts.some((debt) => debt.id === goal.loanId) ? (
                <option value={goal.loanId}>Dívida atual</option>
              ) : null}
              {debts.map((debt) => (
                <option key={debt.id} value={debt.id}>
                  {debt.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : (
        <MoneyField label="Valor da meta" valueCents={targetCents} onChangeCents={setTargetCents} />
      )}
      <Field label="Data alvo (opcional)">
        {(control) => (
          <input
            {...control}
            type="date"
            value={targetDate}
            onChange={(event) => setTargetDate(event.currentTarget.value)}
            className={INPUT_CLASS}
          />
        )}
      </Field>
      <Button type="submit" size="lg" loading={saving}>
        {goal ? 'Salvar' : 'Criar meta'}
      </Button>
    </form>
  )
}

export function ContributionSheet({
  goal,
  onClose,
  onSave,
}: {
  /** `null`: fechada. */
  goal: GoalView | null
  onClose: () => void
  onSave: (goal: GoalView, amountCents: number) => Promise<string | null>
}) {
  return (
    <Sheet
      open={goal !== null}
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={goal ? `Aportar em ${goal.name}` : 'Aportar'}
    >
      {goal ? (
        <ContributionForm
          key={goal.id}
          onSave={async (amountCents) => {
            const error = await onSave(goal, amountCents)
            if (error === null) onClose()
            return error
          }}
        />
      ) : null}
    </Sheet>
  )
}

function ContributionForm({ onSave }: { onSave: (cents: number) => Promise<string | null> }) {
  const [amountCents, setAmountCents] = useState(0)
  const { saving, message, setMessage, submit } = useSubmit()

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (amountCents <= 0) return setMessage('Informe o valor.')
        void submit(() => onSave(amountCents))
      }}
    >
      <ErrorBanner message={message} />
      <MoneyField label="Valor do aporte" valueCents={amountCents} onChangeCents={setAmountCents} />
      <Button type="submit" size="lg" loading={saving} disabled={saving}>
        Aportar
      </Button>
    </form>
  )
}

type Accounts = PlanView['accounts']
type Categories = PlanView['categories']
export type BuyWish = (goal: GoalView, body: Record<string, unknown>) => Promise<string | null>

interface PurchaseProps {
  today: string
  accounts: Accounts
  categories: Categories
  onSave: BuyWish
}

export function PurchaseSheet({
  goal,
  onClose,
  onSave,
  ...rest
}: PurchaseProps & {
  /** `null`: fechada. */
  goal: GoalView | null
  onClose: () => void
}) {
  return (
    <Sheet
      open={goal !== null}
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={goal ? `Comprar ${goal.name}` : 'Comprar'}
      snap="tall"
    >
      {goal ? (
        <PurchaseForm
          {...rest}
          key={goal.id}
          goal={goal}
          onSave={async (target, body) => {
            const error = await onSave(target, body)
            if (error === null) onClose()
            return error
          }}
        />
      ) : null}
    </Sheet>
  )
}

export function PurchaseForm({
  goal,
  today,
  accounts,
  categories,
  onSave,
}: PurchaseProps & { goal: GoalView }) {
  const [accountId, setAccountId] = useState('')
  const [amountCents, setAmountCents] = useState(goal.targetCents)
  const [date, setDate] = useState(today)
  const [installments, setInstallments] = useState('1')
  const [categoryId, setCategoryId] = useState(goal.categoryId ?? '')
  const { saving, message, setMessage, submit } = useSubmit()
  const isCard = accounts.find((account) => account.id === accountId)?.type === 'CREDIT_CARD'

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        const count = isCard ? Number(installments) : 1
        if (!accountId) return setMessage('Escolha a conta ou o cartão.')
        if (amountCents <= 0) return setMessage('Informe o valor.')
        if (!date || date > today) return setMessage('A data não pode ser futura.')
        if (!Number.isInteger(count) || count < 1 || count > 24) {
          return setMessage('Informe de 1 a 24 parcelas.')
        }
        void submit(() =>
          onSave(goal, {
            accountId,
            amountCents,
            date,
            categoryId: categoryId || null,
            ...(isCard ? { installmentCount: count } : {}),
          }),
        )
      }}
    >
      <ErrorBanner message={message} />
      <p className="fc-text-sub text-fc-text-2">
        Lança a despesa e conclui o desejo. Não dá para desfazer por aqui.
      </p>
      <Field label="Conta ou cartão">
        {(control) => (
          <select
            {...control}
            value={accountId}
            onChange={(event) => setAccountId(event.currentTarget.value)}
            className={INPUT_CLASS}
          >
            <option value="">Escolha</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <MoneyField label="Valor da compra" valueCents={amountCents} onChangeCents={setAmountCents} />
      {isCard ? (
        <Field label="Parcelas">
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="numeric"
              maxLength={2}
              value={installments}
              onChange={(event) => setInstallments(event.currentTarget.value)}
              className={INPUT_CLASS}
            />
          )}
        </Field>
      ) : null}
      <Field label="Data">
        {(control) => (
          <input
            {...control}
            type="date"
            max={today}
            value={date}
            onChange={(event) => setDate(event.currentTarget.value)}
            className={INPUT_CLASS}
          />
        )}
      </Field>
      <Field label="Categoria">
        {(control) => (
          <select
            {...control}
            value={categoryId}
            onChange={(event) => setCategoryId(event.currentTarget.value)}
            className={INPUT_CLASS}
          >
            <option value="">Sem categoria</option>
            {categories
              .filter((category) => category.type === 'EXPENSE')
              .map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
          </select>
        )}
      </Field>
      <Button type="submit" size="lg" loading={saving}>
        Comprar
      </Button>
    </form>
  )
}

export type SavePriorities = (ids: string[], previous: string[]) => Promise<string | null>

export function ReorderSheet({
  open,
  onOpenChange,
  goals,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Metas de prioridade ativas, na ordem atual. */
  goals: GoalView[]
  onSave: SavePriorities
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Reordenar prioridades">
      <ReorderForm
        goals={goals}
        onSave={async (ids, previous) => {
          const error = await onSave(ids, previous)
          if (error === null) onOpenChange(false)
          return error
        }}
      />
    </Sheet>
  )
}

export function ReorderForm({ goals, onSave }: { goals: GoalView[]; onSave: SavePriorities }) {
  const [order, setOrder] = useState(goals)
  const { saving, message, submit } = useSubmit()

  const move = (from: number, to: number) =>
    setOrder((current) => {
      const next = [...current]
      next.splice(to, 0, ...next.splice(from, 1))
      return next
    })

  return (
    <div className="flex flex-col gap-4">
      <ErrorBanner message={message} />
      <ol>
        {order.map((goal, index) => (
          <li key={goal.id} className="flex items-center gap-1">
            <ListRow className="min-w-0 flex-1" title={`${index + 1}. ${goal.name}`} />
            <IconButton
              variant="ghost"
              label={`Subir ${goal.name}`}
              icon={<ArrowUp className="size-4" />}
              disabled={saving || index === 0}
              onClick={() => move(index, index - 1)}
            />
            <IconButton
              variant="ghost"
              label={`Descer ${goal.name}`}
              icon={<ArrowDown className="size-4" />}
              disabled={saving || index === order.length - 1}
              onClick={() => move(index, index + 1)}
            />
          </li>
        ))}
      </ol>
      <Button
        size="lg"
        loading={saving}
        onClick={() =>
          void submit(() =>
            onSave(
              order.map((goal) => goal.id),
              goals.map((goal) => goal.id),
            ),
          )
        }
      >
        Salvar ordem
      </Button>
    </div>
  )
}
