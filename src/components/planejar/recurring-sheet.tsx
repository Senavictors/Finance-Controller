'use client'

import { useState } from 'react'

import { Button, Chip, Field, MoneyField, Sheet } from '@/components/fc'
import type { PlanView } from '@/server/modules/budget'
import type { SeriesView } from '@/server/modules/recurring'

import type { ApiFailure } from '@/lib/api-errors'

import { ErrorBanner, useSubmit } from './form-kit'

import {
  buildRecurringBody,
  buildSeriesPatch,
  emptyRecurringForm,
  formFromSeries,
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

/** Nome no corpo da API -> campo do formulário. */
const FIELD_MAP = {
  name: 'name',
  amount: 'amount',
  accountId: 'accountId',
  toAccountId: 'toAccountId',
  categoryId: 'categoryId',
  rrule: 'rrule',
  dayOfMonth: 'rrule',
  dtstart: 'dtstart',
}

type Save = (body: Record<string, unknown>) => Promise<ApiFailure | null>
/** Edição: recebe só o que mudou e os valores anteriores (Desfazer). */
export type SaveSeries = (
  series: SeriesView,
  patch: Record<string, unknown>,
  previous: Record<string, unknown>,
) => Promise<ApiFailure | null>

export function RecurringSheet({
  open,
  onOpenChange,
  plan,
  series = null,
  initial,
  onSave,
  onUpdate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  plan: PlanView
  /** Presente: edita a série; ausente: cria. */
  series?: SeriesView | null
  /** Criação já preenchida (sugestão detectada); `key` remonta o formulário. */
  initial?: { key: string; form: RecurringFormState }
  /** Devolve o erro da API, ou `null` quando salvou. */
  onSave: Save
  onUpdate: SaveSeries
}) {
  const close = (error: ApiFailure | null) => {
    if (error === null) onOpenChange(false)
    return error
  }
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={series ? 'Editar recorrência' : 'Nova recorrência'}
      snap="tall"
    >
      <RecurringForm
        key={series?.id ?? initial?.key ?? 'new'}
        plan={plan}
        series={series}
        initial={initial?.form}
        onSave={async (body) => close(await onSave(body))}
        onUpdate={async (...args) => close(await onUpdate(...args))}
      />
    </Sheet>
  )
}

export function RecurringForm({
  plan,
  series = null,
  initial,
  onSave,
  onUpdate,
}: {
  plan: PlanView
  series?: SeriesView | null
  initial?: RecurringFormState
  onSave: Save
  onUpdate: SaveSeries
}) {
  const [form, setForm] = useState<RecurringFormState>(() =>
    series
      ? formFromSeries(series)
      : (initial ?? emptyRecurringForm(plan.today, plan.accounts[0]?.id ?? '')),
  )
  const { saving, errors, message, fail, submit: send, formRef } = useSubmit(FIELD_MAP)
  const dayField = form.frequency === 'MONTHLY_DAY'

  const set = <K extends keyof RecurringFormState>(key: K, value: RecurringFormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }))
  const hint = shortMonthHint(form)
  const categories = plan.categories.filter(
    (category) => category.type === (form.kind === 'INCOME' ? 'INCOME' : 'EXPENSE'),
  )
  // Conta ou categoria arquivada continua selecionada, mesmo fora das listas.
  const missing = (id: string | null | undefined, list: { id: string }[]) =>
    id && !list.some((item) => item.id === id) ? id : null
  const accountOptions = (current: string | null | undefined) => (
    <>
      {missing(current, plan.accounts) ? (
        <option value={current!}>Conta atual (arquivada)</option>
      ) : null}
      {plan.accounts.map((account) => (
        <option key={account.id} value={account.id}>
          {account.name}
        </option>
      ))}
    </>
  )
  const frequencies =
    series && formFromSeries(series).frequency === 'CUSTOM'
      ? [{ value: 'CUSTOM' as const, label: 'Regra atual' }, ...FREQUENCIES]
      : FREQUENCIES

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (series) {
      const result = buildSeriesPatch(series, form)
      if (!result.ok) return fail(result.errors)
      void send(() => onUpdate(series, result.patch, result.previous))
      return
    }
    const result = buildRecurringBody(form)
    if (!result.ok) return fail(result.errors)
    void send(() => onSave(result.body))
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="flex flex-col gap-4">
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

      {series ? null : (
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
      )}

      <Field label="Conta" error={errors.accountId}>
        {(control) => (
          <select
            {...control}
            value={form.accountId}
            onChange={(event) => set('accountId', event.currentTarget.value)}
            className={INPUT_CLASS}
          >
            <option value="">Escolha</option>
            {accountOptions(series?.accountId)}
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
              {accountOptions(series?.toAccountId)}
            </select>
          )}
        </Field>
      ) : (
        <Field label="Categoria" error={errors.categoryId}>
          {(control) => (
            <select
              {...control}
              value={form.categoryId}
              onChange={(event) => set('categoryId', event.currentTarget.value)}
              className={INPUT_CLASS}
            >
              <option value="">Sem categoria</option>
              {missing(series?.categoryId, categories) ? (
                <option value={series!.categoryId!}>Categoria atual</option>
              ) : null}
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}

      <Field
        label="Frequência"
        htmlFor="recurring-frequency"
        error={dayField ? undefined : errors.rrule}
      >
        <div
          id="recurring-frequency"
          role="group"
          aria-label="Frequência"
          className="flex flex-wrap gap-2"
        >
          {frequencies.map((option) => (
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
        <Field label="Dia do mês" error={errors.rrule} hint={hint ?? undefined}>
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

      <ErrorBanner message={message} />
      <Button type="submit" size="lg" loading={saving}>
        Salvar
      </Button>
    </form>
  )
}
