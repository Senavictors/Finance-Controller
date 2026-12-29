'use client'

import { useState } from 'react'

import {
  Banner,
  blockIllegibleMoney,
  Button,
  Chip,
  Field,
  MoneyField,
  Segmented,
  Sheet,
  useRevealError,
} from '@/components/fc'
import { placeErrors, type PlacedErrors } from '@/lib/api-errors'
import { BrandPicker } from '@/lib/brands'
import type { AccountView } from '@/server/modules/accounts'

import {
  APPLY_DAYS_OPTIONS,
  EMPTY_FORM,
  TYPE_OPTIONS,
  billingDaysChanged,
  buildCreateBody,
  formFromAccount,
  hasOverdraft,
  saveAccountEdit,
  type AccountFormState,
  type ApplyDays,
  type Feedback,
} from './account-ui'
import { callApi } from './api-client'

const INPUT_CLASS =
  'fc-text-body min-h-fc-touch w-full rounded-fc-sm border border-fc-rim bg-fc-glass px-4 text-fc-text outline-none placeholder:text-fc-text-3 focus-visible:border-fc-iris aria-invalid:border-fc-out'

/** Campos com mensagem própria; o corpo da API usa os mesmos nomes. */
const FIELD_MAP = Object.fromEntries(
  [
    'name',
    'type',
    'overdraftLimit',
    'creditLimit',
    'closingDay',
    'dueDay',
    'openingBalance',
    'issuerKey',
    'networkKey',
  ].map((field) => [field, field]),
)
const NO_ERRORS: PlacedErrors = { fields: {}, message: null }

export type AccountSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** `null`: criar conta; conta existente: editar. */
  account: AccountView | null
  onSaved: (feedback: Feedback) => void
}

/**
 * Formulário de conta num `Sheet`. Os campos mudam com o tipo (cartão: limite e dias de
 * fatura; corrente/PJ: cheque especial). A validação de verdade é da API; o sheet mostra as
 * mensagens por campo que ela devolve.
 */
export function AccountSheet({ open, onOpenChange, account, onSaved }: AccountSheetProps) {
  // O pai remonta o formulário (key) a cada abertura; o estado nasce da conta editada.
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={account ? 'Editar conta' : 'Nova conta'}
      snap="tall"
    >
      <AccountForm
        key={account?.id ?? 'new'}
        account={account}
        onCancel={() => onOpenChange(false)}
        onSaved={(feedback) => {
          onOpenChange(false)
          onSaved(feedback)
        }}
      />
    </Sheet>
  )
}

function AccountForm({
  account,
  onCancel,
  onSaved,
}: {
  account: AccountView | null
  onCancel: () => void
  onSaved: (feedback: Feedback) => void
}) {
  const editing = account !== null
  const [form, setForm] = useState<AccountFormState>(() =>
    account ? formFromAccount(account) : EMPTY_FORM,
  )
  const [failure, setFailure] = useState(NO_ERRORS)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [applyDays, setApplyDays] = useState<ApplyDays>('open')

  const formRef = useRevealError<HTMLFormElement>(failure)
  const { fields: errors, message } = failure

  const set = <K extends keyof AccountFormState>(key: K, value: AccountFormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }))
  const isCard = form.type === 'CREDIT_CARD'

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (blockIllegibleMoney(event.currentTarget)) return
    setFailure(NO_ERRORS)
    setSaving(true)
    try {
      const result = account
        ? await saveAccountEdit(callApi, account, form, applyDays)
        : await callApi('POST', '/api/accounts', buildCreateBody(form))
      if (!result.ok) {
        setFailure(placeErrors(result, FIELD_MAP))
        return
      }
      onSaved('tone' in result ? result : { tone: 'success', message: 'Conta criada.' })
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (!account) return
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    setSaving(true)
    setFailure(NO_ERRORS)
    try {
      const result = await callApi('DELETE', `/api/accounts/${account.id}`)
      if (!result.ok) {
        setFailure({ fields: {}, message: result.error })
        setConfirmDelete(false)
        return
      }
      onSaved({ tone: 'success', message: 'Conta excluída.' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="flex flex-col gap-4">
      <Field label="Nome" error={errors.name}>
        {(control) => (
          <input
            {...control}
            name="name"
            type="text"
            autoComplete="off"
            maxLength={60}
            required
            value={form.name}
            onChange={(event) => set('name', event.currentTarget.value)}
            placeholder="Ex.: Conta Exemplo"
            className={INPUT_CLASS}
          />
        )}
      </Field>

      <Field label="Tipo" error={errors.type} htmlFor="account-type">
        <div
          id="account-type"
          role="group"
          aria-label="Tipo de conta"
          className="flex flex-wrap gap-2"
        >
          {TYPE_OPTIONS.map((option) => (
            <Chip
              key={option.value}
              selected={form.type === option.value}
              onPress={() => set('type', option.value)}
            >
              {option.label}
            </Chip>
          ))}
        </div>
      </Field>

      {hasOverdraft(form.type) ? (
        <MoneyField
          label="Cheque especial (limite)"
          hint="Deixe em branco se não tiver."
          error={errors.overdraftLimit}
          valueCents={form.overdraftCents}
          onChangeCents={(cents) => set('overdraftCents', cents)}
        />
      ) : null}

      {isCard ? (
        <>
          <MoneyField
            label="Limite do cartão"
            error={errors.creditLimit}
            valueCents={form.creditCents}
            onChangeCents={(cents) => set('creditCents', cents)}
          />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Dia do fechamento" error={errors.closingDay}>
              {(control) => (
                <input
                  {...control}
                  name="closingDay"
                  type="text"
                  inputMode="numeric"
                  maxLength={2}
                  value={form.closingDay}
                  onChange={(event) => set('closingDay', event.currentTarget.value)}
                  placeholder="1 a 31"
                  className={INPUT_CLASS}
                />
              )}
            </Field>
            <Field label="Dia do vencimento" error={errors.dueDay}>
              {(control) => (
                <input
                  {...control}
                  name="dueDay"
                  type="text"
                  inputMode="numeric"
                  maxLength={2}
                  value={form.dueDay}
                  onChange={(event) => set('dueDay', event.currentTarget.value)}
                  placeholder="1 a 31"
                  className={INPUT_CLASS}
                />
              )}
            </Field>
          </div>
          {billingDaysChanged(form, account) ? (
            <div className="flex flex-col gap-2">
              <span className="fc-text-label text-fc-text-2">Aplicar os novos dias</span>
              <Segmented
                label="Aplicar os novos dias"
                options={APPLY_DAYS_OPTIONS}
                value={applyDays}
                onChange={setApplyDays}
              />
            </div>
          ) : null}
        </>
      ) : null}

      {!editing ? (
        isCard ? (
          <MoneyField
            label="Dívida atual do cartão"
            hint="Só a dívida que você NÃO vai lançar nem importar depois: se importar as compras dessa mesma fatura, o valor dobra. Deixe em branco se estiver zerado."
            error={errors.openingBalance}
            valueCents={form.openingCents}
            onChangeCents={(cents) => set('openingCents', cents)}
          />
        ) : (
          <div className="flex flex-col gap-3">
            <MoneyField
              label="Saldo inicial"
              hint="O saldo que a conta tem hoje no banco."
              error={errors.openingBalance}
              valueCents={form.openingCents}
              onChangeCents={(cents) => set('openingCents', cents)}
            />
            <Segmented
              label="Sinal do saldo"
              options={[
                { value: 'positive', label: 'Positivo' },
                { value: 'negative', label: 'Negativo' },
              ]}
              value={form.openingNegative ? 'negative' : 'positive'}
              onChange={(value) => set('openingNegative', value === 'negative')}
            />
          </div>
        )
      ) : null}

      <Field label="Banco ou emissor" error={errors.issuerKey} htmlFor="account-issuer">
        <div id="account-issuer">
          <BrandPicker
            value={form.issuerKey}
            onChange={(key) => set('issuerKey', key)}
            fallbackLabel={form.name || 'Conta'}
            categories={['bank', 'payment']}
          />
        </div>
      </Field>

      {isCard ? (
        <Field label="Bandeira" error={errors.networkKey} htmlFor="account-network">
          <div id="account-network">
            <BrandPicker
              value={form.networkKey}
              onChange={(key) => set('networkKey', key)}
              fallbackLabel="Bandeira"
              categories={['network']}
            />
          </div>
        </Field>
      ) : null}

      {message ? (
        <Banner tone="out" title="Não foi possível salvar">
          {message}
        </Banner>
      ) : null}

      <div className="flex flex-col gap-2">
        <Button type="submit" size="lg" loading={saving}>
          {editing ? 'Salvar' : 'Criar conta'}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>
          Cancelar
        </Button>
        {editing ? (
          <Button type="button" variant="danger" onClick={remove} disabled={saving}>
            {confirmDelete ? 'Confirmar exclusão' : 'Excluir conta'}
          </Button>
        ) : null}
      </div>
    </form>
  )
}
