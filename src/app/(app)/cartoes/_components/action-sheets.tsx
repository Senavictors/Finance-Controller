'use client'

/** Conteúdo dos sheets de ação da tela Cartões (FC2-F3-08). Só monta o pedido e mostra o retorno. */
import * as React from 'react'

import { callApi } from '@/app/(app)/mais/contas/api-client'
import {
  AmountText,
  Banner,
  Button,
  Field,
  MoneyField,
  Segmented,
  toast,
  type ButtonProps,
} from '@/components/fc'
import { parseMoneyToCents } from '@/lib/money'

import {
  advanceBody,
  defaultSource,
  errorMessage,
  payBody,
  payCheck,
  refundBody,
  selectedTotal,
  singleFlight,
  type ActionEntry,
  type ActionPurchase,
  type ActionStatement,
  type ActionsData,
} from '../actions-ui'
import { fullDay } from '../cartoes-ui'

const INPUT_CLASS =
  'fc-text-body min-h-fc-touch w-full min-w-0 rounded-fc-sm border border-fc-rim bg-fc-glass px-4 text-fc-text outline-none focus-visible:border-fc-iris'

export interface SubmitState {
  busy: boolean
  error: string | null
}

export interface FormProps {
  /** Fecha o sheet e atualiza os dados da página. */
  onDone: () => void
  onBusy?: (busy: boolean) => void
  /** Só para testes de renderização. */
  initialState?: SubmitState
}

const IDLE: SubmitState = { busy: false, error: null }

function useSubmit({ onDone, onBusy, initialState }: FormProps) {
  const [state, setState] = React.useState<SubmitState>(initialState ?? IDLE)
  const [guard] = React.useState(singleFlight)
  const clear = () => setState((s) => (s.error ? { ...s, error: null } : s))

  function send(
    method: string,
    url: string,
    body: unknown,
    success: (data: Record<string, unknown>) => Parameters<typeof toast>[0],
  ) {
    void guard(async () => {
      setState({ busy: true, error: null })
      onBusy?.(true)
      const result = await callApi(method, url, body)
      onBusy?.(false)
      if (!result.ok) {
        setState({ busy: false, error: errorMessage(result) })
        return
      }
      toast({ tone: 'success', ...success(result.data) })
      onDone()
    })
  }

  return { ...state, clear, send }
}

/** Primeiro toque arma a confirmação para este pedido; mudar qualquer campo desarma. */
function ConfirmButton({
  requestKey,
  label,
  confirmLabel,
  busy,
  disabled,
  variant = 'primary',
  onConfirm,
}: {
  requestKey: string | null
  label: string
  confirmLabel: string
  busy: boolean
  disabled?: boolean
  variant?: ButtonProps['variant']
  onConfirm: () => void
}) {
  const [armed, setArmed] = React.useState<string | null>(null)
  const confirming = requestKey !== null && armed === requestKey
  return (
    <div className="flex flex-col gap-2">
      {confirming ? (
        <p role="status" className="fc-text-sub text-fc-pend">
          Confira os dados e toque de novo para confirmar.
        </p>
      ) : null}
      <Button
        size="lg"
        variant={variant}
        loading={busy}
        disabled={disabled || requestKey === null}
        onClick={(event) => {
          // O segundo toque de um duplo toque não vale como confirmação.
          if (event.detail > 1) return
          if (confirming) onConfirm()
          else setArmed(requestKey)
        }}
      >
        {confirming ? confirmLabel : label}
      </Button>
    </div>
  )
}

function ErrorBanner({ error }: { error: string | null }) {
  return error ? (
    <Banner tone="out" title="Não deu certo">
      {error}
    </Banner>
  ) : null
}

function DateField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Field label={label}>
      {(control) => (
        <input
          {...control}
          type="date"
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          className={INPUT_CLASS}
        />
      )}
    </Field>
  )
}

const AMOUNT_MODES = [
  { value: 'total', label: 'Total' },
  { value: 'partial', label: 'Parcial' },
]

export function PayForm({
  data,
  statement,
  initialChosen = false,
  ...props
}: FormProps & {
  data: ActionsData
  statement: ActionStatement
  /** Só para testes de renderização. */
  initialChosen?: boolean
}) {
  const submit = useSubmit(props)
  const [sourceId, setSourceId] = React.useState(
    defaultSource(data.sources, statement.open)?.id ?? '',
  )
  // O erro de saldo só aparece depois de o usuário escolher conta ou valor.
  const [chosen, setChosen] = React.useState(initialChosen)
  const [date, setDate] = React.useState(data.today)
  const [mode, setMode] = React.useState('total')
  const [partial, setPartial] = React.useState(0)
  const amount = mode === 'total' ? statement.open : partial
  const source = data.sources.find((s) => s.id === sourceId)
  const check = source ? payCheck(source, amount) : null
  const body = payBody({ sourceAccountId: sourceId, amount, date })
  const change = <T,>(set: (value: T) => void) => {
    return (value: T) => {
      submit.clear()
      setChosen(true)
      set(value)
    }
  }

  if (!source) {
    return (
      <Banner tone="pend" title="Nenhuma conta para pagar">
        Cadastre uma conta em Mais &gt; Contas.
      </Banner>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <ErrorBanner error={submit.error} />
      <p className="fc-text-body text-fc-text-2 flex flex-wrap items-center gap-x-1">
        {statement.title}: em aberto <AmountText cents={statement.open} tone="neutral" />
      </p>
      <Segmented
        label="Quanto pagar"
        options={AMOUNT_MODES}
        value={mode}
        onChange={change(setMode)}
      />
      {mode === 'partial' ? (
        <MoneyField label="Valor" valueCents={partial} onChangeCents={change(setPartial)} />
      ) : null}
      <Field label="Conta de origem">
        {(control) => (
          <select
            {...control}
            value={sourceId}
            onChange={(event) => change(setSourceId)(event.currentTarget.value)}
            className={INPUT_CLASS}
          >
            {data.sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <p className="fc-text-sub text-fc-text-2 flex flex-wrap items-center gap-x-1">
        Saldo da conta: <AmountText cents={source.current} className="fc-text-sub" />
      </p>
      <DateField label="Data do pagamento" value={date} onChange={change(setDate)} />
      {check?.blocked && !chosen ? (
        <p className="fc-text-sub text-fc-text-2">
          Para continuar, escolha a conta de origem ou pague uma parte.
        </p>
      ) : check?.blocked ? (
        <Banner tone="pend" title="Saldo insuficiente">
          Faltam <AmountText cents={check.excessAfter} tone="neutral" /> nesta conta. Escolha outra
          conta ou um valor menor.
        </Banner>
      ) : check?.willUseOverdraft && amount > 0 ? (
        <Banner tone="pend" title="Vai usar o cheque especial">
          A conta vai ficar usando <AmountText cents={check.usedAfter} tone="neutral" /> do limite.
        </Banner>
      ) : null}
      <ConfirmButton
        requestKey={body ? JSON.stringify(body) : null}
        label="Pagar fatura"
        confirmLabel="Confirmar pagamento"
        busy={submit.busy}
        disabled={check?.blocked}
        onConfirm={() =>
          submit.send('POST', `/api/statements/${statement.id}/payments`, body, () => ({
            message: 'Pagamento registrado',
          }))
        }
      />
    </div>
  )
}

function StatementSelect({
  label,
  value,
  onChange,
  statements,
  placeholder,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  statements: ActionStatement[]
  placeholder: string
}) {
  return (
    <Field label={label}>
      {(control) => (
        <select
          {...control}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          className={INPUT_CLASS}
        >
          <option value="">{placeholder}</option>
          {statements.map((s) => (
            <option key={s.key} value={s.key}>
              {s.title}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}

export function MoveForm({
  data,
  entry,
  ...props
}: FormProps & { data: ActionsData; entry: ActionEntry }) {
  const submit = useSubmit(props)
  const [target, setTarget] = React.useState('')
  const url = `/api/transactions/${entry.id}/move-statement`
  const undo = () => {
    void callApi('POST', url, { targetStatementKey: entry.statementKey }).then((result) => {
      if (result.ok) {
        toast({ message: 'Lançamento devolvido à fatura anterior', tone: 'success' })
        props.onDone()
      } else {
        toast({ message: errorMessage(result), tone: 'error' })
      }
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <ErrorBanner error={submit.error} />
      <StatementSelect
        label="Mover para"
        placeholder="Escolha a fatura"
        statements={data.statements.filter((s) => s.key !== entry.statementKey)}
        value={target}
        onChange={(value) => {
          submit.clear()
          setTarget(value)
        }}
      />
      <Button
        size="lg"
        loading={submit.busy}
        disabled={!target}
        onClick={() =>
          submit.send('POST', url, { targetStatementKey: target }, () => ({
            message: 'Lançamento movido',
            action: { label: 'Desfazer', onPress: undo },
          }))
        }
      >
        Mover
      </Button>
    </div>
  )
}

export function RefundForm({
  data,
  entry,
  ...props
}: FormProps & { data: ActionsData; entry: ActionEntry }) {
  const submit = useSubmit(props)
  const [mode, setMode] = React.useState('total')
  const [partial, setPartial] = React.useState(0)
  const [date, setDate] = React.useState(data.today)
  const [statementKey, setStatementKey] = React.useState('')
  const amount = mode === 'total' ? entry.amount : partial
  const body = refundBody({ amount, date, statementKey })
  const change = <T,>(set: (value: T) => void) => {
    return (value: T) => {
      submit.clear()
      set(value)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <ErrorBanner error={submit.error} />
      <p className="fc-text-body text-fc-text-2 flex flex-wrap items-center gap-x-1">
        {entry.title}: <AmountText cents={entry.amount} tone="neutral" />
      </p>
      <Segmented
        label="Quanto estornar"
        options={AMOUNT_MODES}
        value={mode}
        onChange={change(setMode)}
      />
      {mode === 'partial' ? (
        <MoneyField label="Valor" valueCents={partial} onChangeCents={change(setPartial)} />
      ) : null}
      <DateField label="Data do estorno" value={date} onChange={change(setDate)} />
      <StatementSelect
        label="Fatura do crédito"
        placeholder="Automática (pela data)"
        statements={data.statements}
        value={statementKey}
        onChange={change(setStatementKey)}
      />
      <ConfirmButton
        requestKey={body ? JSON.stringify(body) : null}
        label="Estornar"
        confirmLabel="Confirmar estorno"
        busy={submit.busy}
        onConfirm={() =>
          submit.send('POST', `/api/transactions/${entry.id}/refund`, body, () => ({
            message: 'Estorno registrado',
          }))
        }
      />
    </div>
  )
}

export function AdvanceForm({
  data,
  purchase,
  ...props
}: FormProps & { data: ActionsData; purchase: ActionPurchase }) {
  const submit = useSubmit(props)
  const [numbers, setNumbers] = React.useState<number[]>([])
  const [date, setDate] = React.useState(data.today)
  const [discountText, setDiscountText] = React.useState('')
  const body = advanceBody({ numbers, date, discountText })
  const discount = parseMoneyToCents(discountText)

  return (
    <div className="flex flex-col gap-4">
      <ErrorBanner error={submit.error} />
      <fieldset className="flex flex-col">
        <legend className="fc-text-label text-fc-text-2">Parcelas a antecipar</legend>
        {purchase.advanceable.map((installment) => (
          <label
            key={installment.number}
            className="border-fc-divider min-h-fc-touch flex cursor-pointer items-center gap-3 border-b last:border-b-0"
          >
            <input
              type="checkbox"
              className="accent-fc-iris size-5 shrink-0"
              checked={numbers.includes(installment.number)}
              onChange={(event) => {
                submit.clear()
                const checked = event.currentTarget.checked
                setNumbers((list) =>
                  checked
                    ? [...list, installment.number]
                    : list.filter((n) => n !== installment.number),
                )
              }}
            />
            <span className="fc-text-body text-fc-text min-w-0 flex-1">
              {installment.number}/{purchase.count} ·{' '}
              {fullDay(new Date(`${installment.date}T12:00:00Z`))}
            </span>
            <AmountText cents={installment.amount} tone="neutral" className="fc-text-label" />
          </label>
        ))}
      </fieldset>
      <DateField
        label="Data da antecipação"
        value={date}
        onChange={(value) => {
          submit.clear()
          setDate(value)
        }}
      />
      <Field label="Desconto (opcional)">
        {(control) => (
          <input
            {...control}
            inputMode="decimal"
            placeholder="0,00"
            value={discountText}
            onChange={(event) => {
              submit.clear()
              setDiscountText(event.currentTarget.value)
            }}
            className={INPUT_CLASS}
          />
        )}
      </Field>
      {numbers.length > 0 ? (
        <dl className="fc-text-body flex flex-col gap-1">
          <div className="flex justify-between gap-3">
            <dt className="text-fc-text-2">Parcelas marcadas</dt>
            <dd>
              <AmountText cents={selectedTotal(purchase, numbers)} tone="neutral" />
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-fc-text-2">Desconto</dt>
            <dd>
              <AmountText cents={discount} tone={discount > 0 ? 'in' : 'neutral'} />
            </dd>
          </div>
        </dl>
      ) : null}
      <ConfirmButton
        requestKey={body ? JSON.stringify(body) : null}
        label="Antecipar parcelas"
        confirmLabel="Confirmar antecipação"
        busy={submit.busy}
        onConfirm={() =>
          submit.send('POST', `/api/purchases/${purchase.id}/advance`, body, () => ({
            message: 'Parcelas antecipadas',
          }))
        }
      />
    </div>
  )
}

export function DeletePurchaseForm({
  purchase,
  ...props
}: FormProps & { purchase: ActionPurchase }) {
  const submit = useSubmit(props)
  return (
    <div className="flex flex-col gap-4">
      <ErrorBanner error={submit.error} />
      <p className="fc-text-body text-fc-text">
        Apaga {purchase.description} e todas as {purchase.count} parcelas. Não dá para desfazer.
      </p>
      <ConfirmButton
        requestKey={purchase.id}
        label="Excluir compra"
        confirmLabel="Confirmar exclusão"
        variant="danger"
        busy={submit.busy}
        onConfirm={() =>
          submit.send('DELETE', `/api/purchases/${purchase.id}`, undefined, () => ({
            message: 'Compra excluída',
          }))
        }
      />
    </div>
  )
}
