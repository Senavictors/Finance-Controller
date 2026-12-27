'use client'

import * as React from 'react'

import { Banner, Button, Sheet, Skeleton } from '@/components/fc'
import type { TransactionDto } from '@/server/modules/ledger/http/dto'

import { RefundPanel } from './refund-panel'
import { fetchTxn, patchTxn, type TxnApiResult } from './txn-api'
import type { CategoryChoice } from './txn-edit'
import { TxnEditForm } from './txn-edit-form'

export type TxnEditTarget = {
  id: string
  /** Muda a cada abertura: remonta o conteúdo e busca o detalhe de novo. */
  session: number
  open: boolean
}

export type TxnEditSheetProps = {
  target: TxnEditTarget | null
  categories: readonly CategoryChoice[]
  onClose: (session: number) => void
  onSaved: (session: number) => void
  onDelete: (id: string, session: number) => void
  /** Abre o gasto ou o estorno ligado. */
  onOpenTxn: (id: string) => void
  onLinked: (message: string) => void
}

export function TxnEditSheet({
  target,
  categories,
  onClose,
  onSaved,
  onDelete,
  onOpenTxn,
  onLinked,
}: TxnEditSheetProps) {
  return (
    <Sheet
      open={target?.open ?? false}
      onOpenChange={(open) => {
        if (!open && target) onClose(target.session)
      }}
      title="Editar lançamento"
      snap="tall"
    >
      {target ? (
        <div key={target.session} className="flex flex-col gap-4">
          <RefundPanel id={target.id} onOpenTxn={onOpenTxn} onLinked={onLinked} />
          <TxnEditContent
            id={target.id}
            categories={categories}
            onClose={() => onClose(target.session)}
            onSaved={() => onSaved(target.session)}
            onDelete={() => onDelete(target.id, target.session)}
          />
        </div>
      ) : null}
    </Sheet>
  )
}

function TxnEditContent({
  id,
  categories,
  onClose,
  onSaved,
  onDelete,
}: {
  id: string
  categories: readonly CategoryChoice[]
  onClose: () => void
  onSaved: () => void
  onDelete: () => void
}) {
  const [attempt, setAttempt] = React.useState(0)
  const [detail, setDetail] = React.useState<TxnApiResult<TransactionDto> | null>(null)

  React.useEffect(() => {
    const abort = new AbortController()
    void fetchTxn(id, abort.signal).then((result) => {
      if (!abort.signal.aborted) setDetail(result)
    })
    return () => abort.abort()
  }, [id, attempt])

  if (!detail) {
    return (
      <div className="flex flex-col gap-4" role="status">
        <span className="sr-only">Carregando lançamento</span>
        {[0, 1, 2, 3].map((row) => (
          <Skeleton key={row} className="min-h-fc-touch rounded-fc-sm" />
        ))}
      </div>
    )
  }

  if (!detail.ok) {
    return (
      <div className="flex flex-col gap-4">
        <Banner tone="out" title="Não foi possível abrir o lançamento">
          {detail.error}
        </Banner>
        <Button
          variant="glass"
          onClick={() => {
            setDetail(null)
            setAttempt((value) => value + 1)
          }}
        >
          Tentar de novo
        </Button>
      </div>
    )
  }

  return (
    <TxnEditForm
      txn={detail.data}
      categories={categories}
      save={(body) => patchTxn(id, body)}
      onSaved={onSaved}
      onClose={onClose}
      onDelete={onDelete}
    />
  )
}
