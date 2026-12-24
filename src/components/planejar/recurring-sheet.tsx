'use client'

import { useState } from 'react'

import { Banner, Button, Chip, Field, MoneyField, Sheet } from '@/components/fc'
import type { PlanView } from '@/server/modules/budget'

import {
  buildRecurringBody,
  emptyRecurringForm,
  shortMonthHint,
  WEEKDAY_OPTIONS,
  type RecurringFormState,
  type RecurringFrequency,
  type RecurringKind,
} from './recurring-form'
import { INPUT_CLASS, SERIES_KIND_LABEL } from './ui'

const KINDS: RecurringKind[] = ['BILL', 'SUBSCRIPTION', 'INCOME', 'TRANSFER', 'TAX']
const FREQUENCIES: { value: RecurringFrequency; label: string }[] = [
  { value: 'MONTHLY_DAY', label: 'Mensal no dia' },
  { value: 'MONTHLY_LAST', label: 'Último dia do mês' },
  { value: 'WEEKLY', label: 'Semanal' },
  { value: 'YEARLY', label: 'Anual' },
]

type Save = (body: Record<string, unknown>) => Promise<string | null>

export function RecurringSheet({
  open,
  onOpenChange,
  plan,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  plan: PlanView
  /** Devolve a mensagem de erro, ou `null` quando salvou. */
  onSave: Save
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Nova recorrência" snap="tall">
      <RecurringForm
        plan={plan}
        onSave={async (body) => {
          const error = await onSave(body)
          if (error === null) onOpenChange(false)
          return error
        }}
      />
    </Sheet>
  )
}

function RecurringForm({ plan, onSave }: { plan: PlanView; onSave: Save }) {
  const [form, setForm] = useState<RecurringFormState>(() =>
    emptyRecurringForm(plan.today, plan.accounts[0]?.id ?? ''),
  )
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({})
  const [message, setMessage] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const set = <K extends keyof RecurringFormState>(key: K, value: RecurringFormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }))
  const hint = shortMonthHint(form)
  const categories = plan.categories.filter(
    (category) => category.type === (form.kind === 'INCOME' ? 'INCOME' : 'EXPENSE'),
  )
  const accountOptions = plan.accounts.map((account) => (
    <option key={account.id} value={account.id}>
      {account.name}
    </option>
  ))

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const result = buildRecurringBody(form)
    setMessage(null)
    setErrors(result.ok ? {} : result.errors)
    if (!result.ok) return
    setSaving(true)
    setMessage(await onSave(result.body))
    setSaving(false)
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {message ? (
        <Banner tone="out" title="Não foi possível salvar">
          {message}
        </Banner>
      ) : null}

      <Field label="Nome" error={errors.name}>
        {(control) => (
          <input
            {...control}
            type="text"
            autoComplete="off"
            maxLength={60}
            value={form.name}
            onChange={(event) => set('name', event.currentTarget.value)}
            placeholder="Ex.: Internet"
            className={INPUT_CLASS}
          />
        )}
      </Field>

      <MoneyField
        label="Valor"
        error={errors.amount}
        valueCents={form.amountCents}
        onChangeCents={(cents) => set('amountCents', cents)}
      />

      <Field label="Tipo" htmlFor="recurring-kind">
        <div id="recurring-kind" role="group" aria-label="Tipo" className="flex flex-wrap gap-2">
          {KINDS.map((kind) => (
            <Chip
              key={kind}
              selected={form.kind === kind}
              onPress={() => setForm((f) => ({ ...f, kind, categoryId: '' }))}
            >
              {SERIES_KIND_LABEL[kind]}
            </Chip>
          ))}
        </div>
      </Field>

      <Field label="Conta" error={errors.accountId}>
        {(control) => (
          <select
            {...control}
            value={form.accountId}
            onChange={(event) => set('accountId', event.currentTarget.value)}
            className={INPUT_CLASS}
          >
            <option value="">Escolha</option>
            {accountOptions}
          </select>
        )}
      </Field>

      {form.kind === 'TRANSFER' ? (
        <Field label="Conta de destino" error={errors.toAccountId}>
          {(control) => (
            <select
              {...control}
              value={form.toAccountId}
              onChange={(event) => set('toAccountId', event.currentTarget.value)}
              className={INPUT_CLASS}
            >
              <option value="">Escolha</option>
              {accountOptions}
            </select>
          )}
        </Field>
      ) : (
        <Field label="Categoria">
          {(control) => (
            <select
              {...control}
              value={form.categoryId}
              onChange={(event) => set('categoryId', event.currentTarget.value)}
              className={INPUT_CLASS}
            >
              <option value="">Sem categoria</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}

      <Field label="Frequência" htmlFor="recurring-frequency" error={errors.rrule}>
        <div
          id="recurring-frequency"
          role="group"
          aria-label="Frequência"
          className="flex flex-wrap gap-2"
        >
          {FREQUENCIES.map((option) => (
            <Chip
              key={option.value}
              selected={form.frequency === option.value}
              onPress={() => set('frequency', option.value)}
            >
              {option.label}
            </Chip>
          ))}
        </div>
      </Field>

      {form.frequency === 'MONTHLY_DAY' ? (
        <Field label="Dia do mês" hint={hint ?? undefined}>
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="numeric"
              maxLength={2}
              value={form.dayOfMonth}
              onChange={(event) => set('dayOfMonth', event.currentTarget.value)}
              className={INPUT_CLASS}
            />
          )}
        </Field>
      ) : null}

      {form.frequency === 'WEEKLY' ? (
        <div role="group" aria-label="Dias da semana" className="flex flex-wrap gap-2">
          {WEEKDAY_OPTIONS.map(({ code, label }) => (
            <Chip
              key={code}
              selected={form.weekdays.includes(code)}
              onPress={() =>
                set(
                  'weekdays',
                  form.weekdays.includes(code)
                    ? form.weekdays.filter((day) => day !== code)
                    : [...form.weekdays, code],
                )
              }
            >
              {label}
            </Chip>
          ))}
        </div>
      ) : null}

      <Field
        label="Data inicial"
        error={errors.dtstart}
        hint={form.frequency === 'YEARLY' ? (hint ?? undefined) : undefined}
      >
        {(control) => (
          <input
            {...control}
            type="date"
            value={form.dtstart}
            onChange={(event) => set('dtstart', event.currentTarget.value)}
            className={INPUT_CLASS}
          />
        )}
      </Field>

      <label className="fc-text-body text-fc-text min-h-fc-touch flex items-center gap-3">
        <input
          type="checkbox"
          checked={form.autoConfirm}
          onChange={(event) => set('autoConfirm', event.currentTarget.checked)}
          className="accent-fc-iris size-5"
        />
        Confirmar automaticamente
      </label>

      <Button type="submit" size="lg" loading={saving}>
        Salvar
      </Button>
    </form>
  )
}
