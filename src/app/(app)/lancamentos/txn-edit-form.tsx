'use client'

import * as React from 'react'

import {
  Banner,
  blockIllegibleMoney,
  Button,
  Field,
  MoneyField,
  Segmented,
  useRevealError,
} from '@/components/fc'
import { placeErrors, type PlacedErrors } from '@/lib/api-errors'

import {
  buildPatch,
  categoryOptions,
  editRules,
  formFromDetail,
  type CategoryChoice,
  type TxnDetail,
  type TxnForm,
  type TxnPatchBody,
} from './txn-edit'
import type { TxnApiResult } from './txn-api'

/** Nome no corpo do `PATCH` -> campo do formulário. */
const FIELD_MAP = {
  description: 'description',
  amount: 'amount',
  categoryId: 'category',
  date: 'date',
}

// Sem `fc-text-*` (15px): os campos herdam os >= 16px do `globals.css`, sem zoom do iOS.
const INPUT_CLASS =
  'min-h-fc-touch w-full min-w-0 rounded-fc-sm border border-fc-rim bg-fc-glass px-4 text-fc-text outline-none focus-visible:border-fc-iris aria-invalid:border-fc-out disabled:opacity-50'

const STATUS_OPTIONS = [
  { value: 'PLANNED', label: 'Previsto' },
  { value: 'PENDING', label: 'A confirmar' },
  { value: 'CLEARED', label: 'Confirmado' },
] as const

export type TxnEditFormProps = {
  txn: TxnDetail
  categories: readonly CategoryChoice[]
  save: (body: TxnPatchBody) => Promise<TxnApiResult>
  onSaved: () => void
  /** Nada mudou ou o dono desistiu. */
  onClose: () => void
  onDelete: () => void
}

/** Campos de um lançamento; o que não pode mudar aparece desabilitado, com o motivo em cima. */
export function TxnEditForm({
  txn,
  categories,
  save,
  onSaved,
  onClose,
  onDelete,
}: TxnEditFormProps) {
  const rules = editRules(txn)
  const [form, setForm] = React.useState<TxnForm>(() => formFromDetail(txn))
  const [failure, setFailure] = React.useState<PlacedErrors>({ fields: {}, message: null })
  const [saving, setSaving] = React.useState(false)
  const formRef = useRevealError<HTMLFormElement>(failure)
  const { fields: errors, message } = failure

  const set = <K extends keyof TxnForm>(key: K, value: TxnForm[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (blockIllegibleMoney(event.currentTarget)) return
    const patch = buildPatch(txn, form)
    setFailure({ fields: patch.ok ? {} : patch.errors, message: null })
    if (!patch.ok) return
    if (!patch.body) return onClose()

    setSaving(true)
    const result = await save(patch.body)
    setSaving(false)
    if (!result.ok) return setFailure(placeErrors(result, FIELD_MAP))
    onSaved()
  }

  const canSave = Object.values(rules.editable).some(Boolean)

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="flex flex-col gap-4">
      {rules.notices.map((notice) => (
        <Banner key={notice} tone="info" title={notice} />
      ))}
      <Field label="Descrição" error={errors.description}>
        {(control) => (
          <input
            {...control}
            name="description"
            type="text"
            autoComplete="off"
            maxLength={255}
            disabled={!rules.editable.description}
            value={form.description}
            onChange={(event) => set('description', event.currentTarget.value)}
            className={INPUT_CLASS}
          />
        )}
      </Field>

      <MoneyField
        label="Valor"
        name="amount"
        error={errors.amount}
        disabled={!rules.editable.amount}
        valueCents={form.amountCents}
        onChangeCents={(cents) => set('amountCents', cents)}
      />

      {rules.showCategory ? (
        <Field label="Categoria" error={errors.category}>
          {(control) => (
            <select
              {...control}
              name="categoryId"
              disabled={!rules.editable.category}
              value={form.categoryId ?? ''}
              onChange={(event) => set('categoryId', event.currentTarget.value || null)}
              className={INPUT_CLASS}
            >
              <option value="">Sem categoria</option>
              {categoryOptions(categories, txn).map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : null}

      <Field label="Data" error={errors.date}>
        {(control) => (
          <input
            {...control}
            name="date"
            type="date"
            disabled={!rules.editable.date}
            value={form.date}
            onChange={(event) => set('date', event.currentTarget.value)}
            className={INPUT_CLASS}
          />
        )}
      </Field>

      {/* Conciliado não é uma das três opções: o aviso no topo já diz a situação. */}
      {txn.status !== 'RECONCILED' ? (
        <fieldset disabled={!rules.editable.status} className="min-w-0 disabled:opacity-50">
          <legend className="fc-text-label text-fc-text-2 mb-2">Situação</legend>
          <Segmented
            label="Situação"
            options={STATUS_OPTIONS}
            value={form.status}
            onChange={(value) => set('status', value)}
          />
        </fieldset>
      ) : null}

      {message ? (
        <Banner tone="out" title="Não foi possível salvar">
          {message}
        </Banner>
      ) : null}

      <div className="flex flex-col gap-2">
        <Button type="submit" size="lg" loading={saving} disabled={!canSave}>
          Salvar
        </Button>
        <Button variant="ghost" onClick={onClose} disabled={saving}>
          Cancelar
        </Button>
        <Button variant="danger" onClick={onDelete} disabled={saving || !rules.canDelete}>
          Excluir
        </Button>
      </div>
    </form>
  )
}
