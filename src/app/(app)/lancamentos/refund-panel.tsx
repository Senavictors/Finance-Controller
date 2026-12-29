'use client'

import * as React from 'react'

import {
  AmountText,
  Banner,
  Button,
  ListRow,
  RefundTag,
  REFUND_SITUATION_LABEL,
} from '@/components/fc'
import { blockIllegibleMoney, MoneyField, useRevealError } from '@/components/fc/field'
import { Money } from '@/components/fc/privacy/sensitive'
import { shortDay } from '@/lib/period'
import type { RefundLineDto, RefundLinkDto } from '@/server/modules/ledger/http/refund-route'

import { deleteRefundLink, fetchRefundLink, saveRefundLink } from './txn-api'

const ROLE_LABEL = { estorno: 'Estorno', reembolso: 'Reembolso' } as const

/** Parte de reembolso sendo criada ou editada. */
export type PartDraft = { expense: RefundLineDto; cents: number }

function LinkedRow({
  line,
  tone,
  onPress,
}: {
  line: RefundLineDto
  tone: 'info' | 'neutral'
  onPress: () => void
}) {
  return (
    <ListRow
      onPress={onPress}
      title={line.description}
      subtitle={`${shortDay(line.date)} · ${line.accountName}`}
      trailing={<AmountText cents={line.amount} tone={tone} className="fc-text-label" />}
    />
  )
}

export type RefundPanelViewProps = {
  links: RefundLinkDto
  picking: boolean
  search: string
  busy: boolean
  error: string | null
  draft?: PartDraft | null
  onSearch: (value: string) => void
  onPick: () => void
  onCancelPick: () => void
  onLink: (expenseId: string) => void
  /** Sem `expenseId`, remove todos os vínculos. */
  onUnlink: (expenseId?: string) => void
  onDraft?: (draft: PartDraft | null) => void
  onSaveDraft?: () => void
  onOpenTxn: (id: string) => void
}

function ExpensePicker({
  links,
  search,
  busy,
  onSearch,
  onCancelPick,
  onChoose,
}: Pick<RefundPanelViewProps, 'links' | 'search' | 'busy' | 'onSearch' | 'onCancelPick'> & {
  onChoose: (line: NonNullable<RefundLinkDto['candidates']>[number]) => void
}) {
  return (
    <div className="flex w-full flex-col gap-2">
      <label className="flex flex-col gap-1">
        <span className="fc-text-label text-fc-text-2">Buscar o gasto</span>
        <input
          type="search"
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          className="min-h-fc-touch rounded-fc-sm border-fc-rim bg-fc-glass text-fc-text focus-visible:border-fc-iris w-full min-w-0 border px-4 outline-none"
        />
      </label>
      {links.candidates === undefined ? (
        <p className="fc-text-sub text-fc-text-2" role="status">
          Carregando gastos
        </p>
      ) : links.candidates.length === 0 ? (
        <p className="fc-text-sub text-fc-text-2">Nenhum gasto com espaço para este valor.</p>
      ) : (
        <div>
          {links.candidates.map((line) => (
            <LinkedRow
              key={line.id}
              line={line}
              tone="neutral"
              onPress={() => !busy && onChoose(line)}
            />
          ))}
        </div>
      )}
      <Button variant="ghost" onClick={onCancelPick} disabled={busy}>
        Cancelar escolha
      </Button>
    </div>
  )
}

/** Reembolso: as partes, o que falta ligar e o campo de valor. */
function Parts(props: RefundPanelViewProps) {
  const { links, picking, busy, error, draft, onDraft, onSaveDraft, onUnlink, onOpenTxn } = props
  const draftRef = useRevealError<HTMLFormElement>(error)
  return (
    <div className="flex w-full flex-col gap-2">
      {links.parts.length > 0 ? (
        <>
          <h3 className="fc-text-label text-fc-text-2">Gastos ligados</h3>
          {links.parts.map(({ expense, amountCents }) => (
            <div key={expense.id} className="flex flex-col">
              <LinkedRow
                line={{ ...expense, amount: amountCents }}
                tone="neutral"
                onPress={() => onOpenTxn(expense.id)}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => onDraft?.({ expense, cents: amountCents })}
                >
                  Editar valor
                </Button>
                <Button variant="ghost" disabled={busy} onClick={() => onUnlink(expense.id)}>
                  Remover
                </Button>
              </div>
            </div>
          ))}
        </>
      ) : null}
      {links.missingCents > 0 ? (
        <p className="fc-text-sub text-fc-text-2">
          falta ligar <Money cents={links.missingCents} />
        </p>
      ) : null}
      {draft ? (
        <form
          ref={draftRef}
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (blockIllegibleMoney(event.currentTarget)) return
            onSaveDraft?.()
          }}
        >
          <MoneyField
            key={draft.expense.id}
            label={`Valor em ${draft.expense.description}`}
            error={error ?? undefined}
            valueCents={draft.cents}
            onChangeCents={(cents) => onDraft?.({ ...draft, cents })}
          />
          <Button type="submit" disabled={busy || draft.cents <= 0}>
            Salvar valor
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => onDraft?.(null)}>
            Cancelar
          </Button>
        </form>
      ) : picking ? (
        <ExpensePicker
          {...props}
          onChoose={(line) => onDraft?.({ expense: line, cents: line.suggestedCents })}
        />
      ) : links.missingCents > 0 ? (
        <Button variant="glass" onClick={props.onPick}>
          {links.parts.length > 0 ? 'Adicionar gasto' : 'Vincular a um gasto'}
        </Button>
      ) : null}
      {links.parts.length > 1 && !draft ? (
        <Button variant="ghost" disabled={busy} onClick={() => onUnlink()}>
          Desvincular tudo
        </Button>
      ) : null}
    </div>
  )
}

/** Vínculos do lançamento aberto. Sem estorno nem vínculo, não aparece nada. */
export function RefundPanelView(props: RefundPanelViewProps) {
  const { links, picking, busy, error, draft, onPick, onLink, onUnlink, onOpenTxn } = props
  // Havendo vínculo, o desvincular aparece mesmo que o papel não seja reconhecido.
  const linked = links.refundOf !== null || links.parts.length > 0
  if (!links.role && !linked && links.refunds.length === 0) return null
  return (
    <section className="flex flex-col gap-3" aria-label="Estorno">
      {/* Com um valor em edição, o erro aparece no campo. */}
      {error && !(links.divisible && draft) ? (
        <Banner tone="out" title="Não foi possível concluir">
          {error}
        </Banner>
      ) : null}

      {links.refunds.length > 0 && links.situation ? (
        <div className="flex flex-col gap-2">
          <RefundTag label={REFUND_SITUATION_LABEL[links.situation]} />
          <p className="fc-text-sub text-fc-text-2">
            voltou <Money cents={links.returnedCents} /> · ficou{' '}
            <Money cents={links.remainingCents} />
          </p>
          <div>
            {links.refunds.map((line) => (
              <LinkedRow key={line.id} line={line} tone="info" onPress={() => onOpenTxn(line.id)} />
            ))}
          </div>
        </div>
      ) : null}

      {links.role || linked ? (
        <div className="flex flex-col items-start gap-2">
          <RefundTag label={ROLE_LABEL[links.role ?? 'estorno']} />
          {links.divisible ? (
            <Parts {...props} />
          ) : links.refundOf ? (
            <div className="w-full">
              <h3 className="fc-text-label text-fc-text-2">Gasto original</h3>
              <LinkedRow
                line={links.refundOf}
                tone="neutral"
                onPress={() => onOpenTxn(links.refundOf!.id)}
              />
              <Button variant="ghost" onClick={() => onUnlink()} disabled={busy}>
                Desvincular
              </Button>
            </div>
          ) : picking ? (
            <ExpensePicker {...props} onChoose={(line) => onLink(line.id)} />
          ) : (
            <Button variant="glass" onClick={onPick}>
              Vincular a um gasto
            </Button>
          )}
        </div>
      ) : null}
    </section>
  )
}

export function RefundPanel({
  id,
  onOpenTxn,
  onLinked,
}: {
  id: string
  onOpenTxn: (id: string) => void
  onLinked: (message: string) => void
}) {
  const [links, setLinks] = React.useState<RefundLinkDto | null>(null)
  const [picking, setPicking] = React.useState(false)
  const [draft, setDraft] = React.useState<PartDraft | null>(null)
  const [search, setSearch] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [version, setVersion] = React.useState(0)
  const deferred = React.useDeferredValue(search)
  const query = picking ? deferred : null

  React.useEffect(() => {
    const abort = new AbortController()
    void fetchRefundLink(id, query, abort.signal).then((result) => {
      if (abort.signal.aborted) return
      if (result.ok) setLinks(result.data)
      else setError(result.error)
    })
    return () => abort.abort()
  }, [id, query, version])

  async function save(run: () => ReturnType<typeof saveRefundLink>, message: string) {
    setBusy(true)
    setError(null)
    const result = await run()
    setBusy(false)
    if (!result.ok) return setError(result.error)
    setPicking(false)
    setDraft(null)
    setSearch('')
    setVersion((value) => value + 1)
    onLinked(message)
  }

  if (!links) {
    return error ? (
      <Banner tone="out" title="Não foi possível ver os vínculos">
        {error}
      </Banner>
    ) : null
  }

  return (
    <RefundPanelView
      links={links}
      picking={picking}
      search={search}
      busy={busy}
      error={error}
      draft={draft}
      onSearch={setSearch}
      onPick={() => setPicking(true)}
      onCancelPick={() => setPicking(false)}
      onLink={(expenseId) =>
        void save(() => saveRefundLink(id, expenseId), 'Estorno vinculado ao gasto')
      }
      onUnlink={(expenseId) => void save(() => deleteRefundLink(id, expenseId), 'Vínculo removido')}
      onDraft={(next) => {
        setError(null)
        setDraft(next)
      }}
      onSaveDraft={() => {
        if (!draft) return
        void save(() => saveRefundLink(id, draft.expense.id, draft.cents), 'Valor ligado ao gasto')
      }}
      onOpenTxn={onOpenTxn}
    />
  )
}
