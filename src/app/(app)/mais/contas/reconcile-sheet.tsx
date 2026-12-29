'use client'

import { Sensitive } from '@/components/fc/privacy/sensitive'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

import {
  AmountText,
  Banner,
  Button,
  Field,
  MoneyField,
  Segmented,
  Sheet,
  useRevealError,
} from '@/components/fc'
import { placeErrors, type ApiFailure, type PlacedErrors } from '@/lib/api-errors'
import { todayInBusinessZone } from '@/lib/period'
import type { AccountView } from '@/server/modules/accounts'
import type { ReconciliationPreview, ReconciliationResult } from '@/server/modules/ledger'
import type { ReconciliationDto } from '@/server/modules/ledger/http/reconciliation-dto'

import { callApi } from './api-client'
import {
  buildReconcileBody,
  describeHistory,
  describeSuspect,
  emptyReconcileForm,
  isAmountTyped,
  summarizePreview,
  type ReconcileFormState,
  type SuspectDto,
} from './reconcile-ui'

const INPUT_CLASS =
  'fc-text-body min-h-fc-touch w-full rounded-fc-sm border border-fc-rim bg-fc-glass px-4 text-fc-text outline-none focus-visible:border-fc-iris'

const FIELD_MAP = { bankBalance: 'amount', asOfDate: 'date' }

/** Onde o erro aconteceu: o aviso fica junto do botão que foi tocado. */
type Failure = PlacedErrors & { at: 'check' | 'register' | 'undo' }

function FailureBanner({ failure, at }: { failure: Failure | null; at: Failure['at'] }) {
  return failure?.at === at && failure.message ? (
    <Banner tone="out" title="Não foi possível concluir">
      {failure.message}
    </Banner>
  ) : null
}

export type ReconcileSheetProps = {
  /** `null`: fechado. */
  account: AccountView | null
  onClose: () => void
}

/**
 * "Conferir saldo" (FC2-F1-04): informa o saldo real numa data, mostra a prévia e, só quando
 * pedido, registra o ajuste da diferença. Nada é calculado aqui além da apresentação.
 */
export function ReconcileSheet({ account, onClose }: ReconcileSheetProps) {
  return (
    <Sheet
      open={account !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      // O título do sheet é uma linha só: o nome da conta vai no corpo, onde quebra.
      title="Conferir saldo"
      snap="tall"
    >
      {account ? (
        <>
          <p className="fc-text-body text-fc-text-2 pb-3 wrap-break-word">{account.name}</p>
          <ReconcileForm key={account.id} account={account} />
        </>
      ) : null}
    </Sheet>
  )
}

function ReconcileForm({ account }: { account: AccountView }) {
  const router = useRouter()
  const [today] = useState(() => todayInBusinessZone())
  const [form, setForm] = useState<ReconcileFormState>(() => emptyReconcileForm(today))
  // A prévia e a confirmação valem só para o corpo que as gerou: mudou o campo, somem.
  const [preview, setPreview] = useState<{ key: string; data: ReconciliationPreview } | null>(null)
  const [confirmKey, setConfirmKey] = useState<string | null>(null)
  const [done, setDone] = useState<{ before: number; after: number } | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const rootRef = useRevealError<HTMLDivElement>(failure)
  const fail = (at: Failure['at'], result: ApiFailure) =>
    setFailure({ at, ...placeErrors(result, FIELD_MAP) })
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState<ReconciliationDto[] | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [suspects, setSuspects] = useState<{ key: string; data: SuspectDto[] } | null>(null)
  const [undoId, setUndoId] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void callApi('GET', `/api/accounts/${account.id}/reconciliations`).then((result) => {
      if (!active) return
      if (result.ok) {
        setHistory(result.data.reconciliations as ReconciliationDto[])
        setHistoryError(null)
      } else {
        setHistoryError(result.error)
      }
    })
    return () => {
      active = false
    }
  }, [account.id, version])

  const isCard = account.type === 'CREDIT_CARD'
  const body = buildReconcileBody(account.type, form, today)
  const key = body ? JSON.stringify(body) : null
  const current = preview && preview.key === key ? preview.data : null
  const summary = current ? summarizePreview(current) : null
  const confirming = key !== null && confirmKey === key

  const set = (patch: Partial<ReconcileFormState>) => {
    setForm((state) => ({ ...state, ...patch }))
    setFailure(null)
    setDone(null)
  }

  async function check(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!body || !key) return
    setFailure(null)
    setDone(null)
    setConfirmKey(null)
    setBusy(true)
    try {
      const result = await callApi('POST', `/api/accounts/${account.id}/reconcile`, body)
      if (!result.ok) {
        fail('check', result)
        return
      }
      const data = result.data as unknown as ReconciliationPreview
      setPreview({ key, data })
      if (data.difference !== 0) {
        const found = await callApi('POST', `/api/accounts/${account.id}/suspects`, body)
        if (found.ok) setSuspects({ key, data: found.data.suspects as SuspectDto[] })
        else fail('check', found)
      }
    } finally {
      setBusy(false)
    }
  }

  async function register() {
    if (!body || !summary) return
    if (summary.needsConfirmation && !confirming) {
      setConfirmKey(key)
      return
    }
    setFailure(null)
    setBusy(true)
    try {
      const result = await callApi('POST', `/api/accounts/${account.id}/reconcile`, {
        ...body,
        createAdjustment: true,
      })
      if (!result.ok) {
        fail('register', result)
        setConfirmKey(null)
        return
      }
      const data = result.data as unknown as ReconciliationResult
      setDone({ before: summary.appBalance, after: data.after })
      setPreview(null)
      setConfirmKey(null)
      setVersion((value) => value + 1)
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  async function undo(reconciliationId: string) {
    if (undoId !== reconciliationId) {
      setUndoId(reconciliationId)
      return
    }
    setFailure(null)
    setDone(null)
    setBusy(true)
    try {
      const result = await callApi('POST', `/api/accounts/${account.id}/reconciliations/undo`, {
        reconciliationId,
      })
      if (!result.ok) {
        fail('undo', result)
        return
      }
      setPreview(null)
      setSuspects(null)
      setVersion((value) => value + 1)
      router.refresh()
    } finally {
      setUndoId(null)
      setBusy(false)
    }
  }

  const found = current && suspects && suspects.key === key ? suspects.data : []
  const lastActiveId = history?.find((row) => row.status !== 'UNDONE')?.id

  return (
    <div ref={rootRef} className="flex flex-col gap-4">
      <form onSubmit={check} noValidate className="flex flex-col gap-4">
        <Field label="Data do saldo" error={failure?.fields.date}>
          {(control) => (
            <input
              {...control}
              type="date"
              name="asOfDate"
              max={today}
              value={form.date}
              onChange={(event) => set({ date: event.currentTarget.value })}
              className={INPUT_CLASS}
            />
          )}
        </Field>
        {/* O `MoneyField` entrega 0 para campo vazio; o texto cru chega pelo evento que sobe. */}
        <div
          onChange={(event) =>
            set({ typed: isAmountTyped((event.target as HTMLInputElement).value) })
          }
        >
          <MoneyField
            label={isCard ? 'Valor devido' : 'Saldo real'}
            hint={
              isCard
                ? 'Tudo o que você deve até a data, incluindo a fatura aberta, sem parcelas futuras.'
                : 'O saldo que o banco mostra nessa data.'
            }
            error={failure?.fields.amount}
            valueCents={form.cents}
            onChangeCents={(cents) => set({ cents })}
          />
        </div>
        {!isCard ? (
          <Segmented
            label="Sinal do saldo"
            options={[
              { value: 'positive', label: 'Positivo' },
              { value: 'negative', label: 'Negativo' },
            ]}
            value={form.negative ? 'negative' : 'positive'}
            onChange={(value) => set({ negative: value === 'negative' })}
          />
        ) : null}
        <FailureBanner failure={failure} at="check" />
        <Button type="submit" size="lg" variant="glass" loading={busy} disabled={!body}>
          Conferir
        </Button>
      </form>

      {summary ? (
        <section aria-label="Resultado da conferência" className="flex flex-col gap-3">
          <dl className="fc-text-body flex flex-col gap-1">
            <div className="flex justify-between gap-3">
              <dt className="text-fc-text-2">Saldo no app</dt>
              <dd>
                <AmountText cents={summary.appBalance} />
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-fc-text-2">Saldo informado</dt>
              <dd>
                <AmountText cents={summary.bankBalance} />
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-fc-text-2">Diferença</dt>
              <dd>
                <AmountText cents={summary.gap} tone={summary.tone} />
              </dd>
            </div>
          </dl>
          {summary.replaceText ? (
            <p className="fc-text-sub text-fc-text-2">
              <Sensitive>{summary.replaceText}</Sensitive>
            </p>
          ) : null}
          {summary.pendingText ? (
            <p className="fc-text-sub text-fc-text-3">
              <Sensitive>{summary.pendingText}</Sensitive>
            </p>
          ) : null}
          {found.length > 0 ? (
            <div className="flex flex-col gap-2">
              <h3 className="fc-text-label text-fc-text-2">O que pode explicar a diferença</h3>
              <ul>
                {found.map((suspect, index) => (
                  <li
                    key={`${suspect.kind}-${index}`}
                    className="border-fc-divider border-b py-2 last:border-b-0"
                  >
                    <p className="fc-text-sub text-fc-text-2">{suspect.reason}</p>
                    {suspect.items.map((txn) => (
                      <p key={txn.id} className="fc-text-body flex justify-between gap-3">
                        <span className="text-fc-text">{describeSuspect(txn)}</span>
                        <AmountText cents={txn.amount} />
                      </p>
                    ))}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="fc-text-sub text-fc-text-3">
            Registrar trava os lançamentos efetivados até a data. Dá para desfazer.
          </p>
          <FailureBanner failure={failure} at="register" />
          <Button size="lg" loading={busy} onClick={register}>
            <Sensitive>{confirming ? summary.confirmLabel : summary.actionLabel}</Sensitive>
          </Button>
        </section>
      ) : null}

      {done ? (
        <p role="status" className="fc-text-body text-fc-in">
          Conferência registrada. Antes <AmountText cents={done.before} />, depois{' '}
          <AmountText cents={done.after} />.
        </p>
      ) : null}

      <section aria-label="Histórico de conferências" className="flex flex-col gap-2">
        <h3 className="fc-text-label text-fc-text-2">Conferências anteriores</h3>
        <FailureBanner failure={failure} at="undo" />
        {historyError ? (
          <p className="fc-text-sub text-fc-out">{historyError}</p>
        ) : history === null ? (
          <p className="fc-text-sub text-fc-text-3">Carregando…</p>
        ) : history.length === 0 ? (
          <p className="fc-text-sub text-fc-text-3">Nenhuma conferência ainda.</p>
        ) : (
          <ul>
            {history.map((row) => {
              const item = describeHistory(row)
              return (
                <li key={row.id} className="border-fc-divider border-b py-2 last:border-b-0">
                  <p className="fc-text-body text-fc-text">{item.title}</p>
                  <p className="fc-text-sub text-fc-text-2">
                    <Sensitive>{item.detail}</Sensitive>
                  </p>
                  {row.id === lastActiveId ? (
                    <>
                      {undoId === row.id ? (
                        <p role="status" className="fc-text-sub text-fc-text-2">
                          Os lançamentos são destravados e o ajuste desta conferência é apagado.
                        </p>
                      ) : null}
                      <Button variant="ghost" disabled={busy} onClick={() => undo(row.id)}>
                        {undoId === row.id ? 'Confirmar' : 'Desfazer'}
                      </Button>
                    </>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
