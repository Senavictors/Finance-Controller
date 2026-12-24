'use client'

import { useRef, useState } from 'react'

import { Banner, Button, Chip, Field, MoneyField, Sheet } from '@/components/fc'
import type { PlanView } from '@/server/modules/budget'
import type { GoalKind, GoalView } from '@/server/modules/goals'

import { GOAL_KIND_LABEL, INPUT_CLASS } from './ui'

const KINDS: GoalKind[] = ['RESERVE', 'PRIORITY', 'WISH', 'DEBT_PAYOFF']

/** Envia uma vez por vez: o backend não é idempotente em aportes. */
function useSubmit() {
  const running = useRef(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function submit(send: () => Promise<string | null>) {
    if (running.current) return
    running.current = true
    setSaving(true)
    setMessage(null)
    try {
      setMessage(await send())
    } finally {
      running.current = false
      setSaving(false)
    }
  }
  return { saving, message, setMessage, submit }
}

const errorBanner = (message: string | null) =>
  message ? (
    <Banner tone="out" title="Não foi possível salvar">
      {message}
    </Banner>
  ) : null

export function GoalSheet({
  open,
  onOpenChange,
  debts,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  debts: PlanView['debts']['items']
  onSave: (body: Record<string, unknown>) => Promise<string | null>
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Nova meta" snap="tall">
      <GoalForm
        debts={debts.filter((debt) => debt.linkable)}
        onSave={async (body) => {
          const error = await onSave(body)
          if (error === null) onOpenChange(false)
          return error
        }}
      />
    </Sheet>
  )
}

function GoalForm({
  debts,
  onSave,
}: {
  debts: PlanView['debts']['items']
  onSave: (body: Record<string, unknown>) => Promise<string | null>
}) {
  const [kind, setKind] = useState<GoalKind>('RESERVE')
  const [name, setName] = useState('')
  const [targetCents, setTargetCents] = useState(0)
  const [targetDate, setTargetDate] = useState('')
  const [loanId, setLoanId] = useState('')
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
      {errorBanner(message)}
      <div role="group" aria-label="Tipo de meta" className="flex flex-wrap gap-2">
        {KINDS.map((option) => (
          <Chip key={option} selected={kind === option} onPress={() => setKind(option)}>
            {GOAL_KIND_LABEL[option]}
          </Chip>
        ))}
      </div>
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
        Criar meta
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
      {errorBanner(message)}
      <MoneyField label="Valor do aporte" valueCents={amountCents} onChangeCents={setAmountCents} />
      <Button type="submit" size="lg" loading={saving} disabled={saving}>
        Aportar
      </Button>
    </form>
  )
}
