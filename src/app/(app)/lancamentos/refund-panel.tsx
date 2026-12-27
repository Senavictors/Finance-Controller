'use client'

import * as React from 'react'

import { AmountText, Banner, Button, ListRow, RefundTag } from '@/components/fc'
import { Money } from '@/components/fc/privacy/sensitive'
import { shortDay } from '@/lib/period'
import type { RefundLineDto, RefundLinkDto } from '@/server/modules/ledger/http/refund-route'

import { fetchRefundLink, saveRefundLink } from './txn-api'

const ROLE_LABEL = { estorno: 'Estorno', reembolso: 'Reembolso' } as const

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
  onSearch: (value: string) => void
  onPick: () => void
  onCancelPick: () => void
  onLink: (expenseId: string) => void
  onUnlink: () => void
  onOpenTxn: (id: string) => void
}

/** Vínculos do lançamento aberto. Sem estorno nem vínculo, não aparece nada. */
export function RefundPanelView({
  links,
  picking,
  search,
  busy,
  error,
  onSearch,
  onPick,
  onCancelPick,
  onLink,
  onUnlink,
  onOpenTxn,
}: RefundPanelViewProps) {
  if (!links.role && !links.refundOf && links.refunds.length === 0) return null
  return (
    <section className="flex flex-col gap-3" aria-label="Estorno">
      {error ? (
        <Banner tone="out" title="Não foi possível concluir">
          {error}
        </Banner>
      ) : null}

      {links.refunds.length > 0 ? (
        <div className="flex flex-col gap-2">
          <RefundTag label={links.situation === 'estornado' ? 'Estornado' : 'Estornado em parte'} />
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

      {links.role ? (
        <div className="flex flex-col items-start gap-2">
          <RefundTag label={ROLE_LABEL[links.role]} />
          {links.refundOf ? (
            <div className="w-full">
              <h3 className="fc-text-label text-fc-text-2">Gasto original</h3>
              <LinkedRow
                line={links.refundOf}
                tone="neutral"
                onPress={() => onOpenTxn(links.refundOf!.id)}
              />
              <Button variant="ghost" onClick={onUnlink} disabled={busy}>
                Desvincular
              </Button>
            </div>
          ) : picking ? (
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
                <p className="fc-text-sub text-fc-text-2">
                  Nenhum gasto com espaço para este valor.
                </p>
              ) : (
                <div>
                  {links.candidates.map((line) => (
                    <LinkedRow
                      key={line.id}
                      line={line}
                      tone="neutral"
                      onPress={() => !busy && onLink(line.id)}
                    />
                  ))}
                </div>
              )}
              <Button variant="ghost" onClick={onCancelPick} disabled={busy}>
                Cancelar escolha
              </Button>
            </div>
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

  async function save(expenseId: string | null) {
    setBusy(true)
    setError(null)
    const result = await saveRefundLink(id, expenseId)
    setBusy(false)
    if (!result.ok) return setError(result.error)
    setPicking(false)
    setSearch('')
    setVersion((value) => value + 1)
    onLinked(expenseId === null ? 'Vínculo removido' : 'Estorno vinculado ao gasto')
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
      onSearch={setSearch}
      onPick={() => setPicking(true)}
      onCancelPick={() => setPicking(false)}
      onLink={(expenseId) => void save(expenseId)}
      onUnlink={() => void save(null)}
      onOpenTxn={onOpenTxn}
    />
  )
}
