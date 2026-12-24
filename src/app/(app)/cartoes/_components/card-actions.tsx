'use client'

/** Um sheet só para as ações da tela Cartões: o conteúdo troca conforme o alvo. */
import * as React from 'react'
import { useRouter } from 'next/navigation'

import { Button, ListRow, Sheet, type ButtonProps, type ListRowProps } from '@/components/fc'

import type { ActionsData } from '../actions-ui'
import { AdvanceForm, DeletePurchaseForm, MoveForm, PayForm, RefundForm } from './action-sheets'

export type ActionTarget =
  | { type: 'pay'; statementKey: string }
  | { type: 'entry'; id: string }
  | { type: 'purchase'; id: string }
  | { type: 'move' | 'refund'; id: string }
  | { type: 'advance' | 'delete'; id: string }

const Context = React.createContext<((target: ActionTarget) => void) | null>(null)

const TITLES = {
  pay: 'Pagar fatura',
  move: 'Mover de fatura',
  refund: 'Estornar',
  advance: 'Antecipar parcelas',
  delete: 'Excluir compra',
}

/** Menu do lançamento ou da compra parcelada. */
export function ActionMenu({
  data,
  target,
  onPick,
}: {
  data: ActionsData
  target: { type: 'entry' | 'purchase'; id: string }
  onPick: (next: ActionTarget) => void
}) {
  const entry = target.type === 'entry' ? data.entries[target.id] : undefined
  const purchaseId = target.type === 'purchase' ? target.id : entry?.purchaseId
  const purchase = purchaseId ? data.purchases[purchaseId] : undefined
  return (
    <div className="flex flex-col gap-3">
      {entry?.canMove ? (
        <Button size="lg" variant="glass" onClick={() => onPick({ type: 'move', id: entry.id })}>
          Mover para outra fatura
        </Button>
      ) : null}
      {entry?.canRefund ? (
        <Button size="lg" variant="glass" onClick={() => onPick({ type: 'refund', id: entry.id })}>
          Estornar
        </Button>
      ) : null}
      {purchase && purchase.advanceable.length > 0 ? (
        <Button
          size="lg"
          variant="glass"
          onClick={() => onPick({ type: 'advance', id: purchase.id })}
        >
          Antecipar parcelas
        </Button>
      ) : null}
      {purchase ? (
        <Button
          size="lg"
          variant="ghost"
          onClick={() => onPick({ type: 'delete', id: purchase.id })}
        >
          Excluir compra parcelada
        </Button>
      ) : null}
    </div>
  )
}

function titleOf(data: ActionsData, target: ActionTarget): string {
  if (target.type === 'entry') return data.entries[target.id]?.title ?? 'Lançamento'
  if (target.type === 'purchase') return data.purchases[target.id]?.description ?? 'Compra'
  return TITLES[target.type]
}

export function CardActions({ data, children }: { data: ActionsData; children: React.ReactNode }) {
  const router = useRouter()
  const [target, setTarget] = React.useState<ActionTarget | null>(null)
  const [busy, setBusy] = React.useState(false)

  const done = () => {
    setTarget(null)
    router.refresh()
  }
  const form = { onDone: done, onBusy: setBusy }

  function content(current: ActionTarget) {
    switch (current.type) {
      case 'entry':
      case 'purchase':
        return <ActionMenu data={data} target={current} onPick={setTarget} />
      case 'pay': {
        const statement = data.statements.find((s) => s.key === current.statementKey)
        return statement ? <PayForm data={data} statement={statement} {...form} /> : null
      }
      case 'move':
      case 'refund': {
        const entry = data.entries[current.id]
        if (!entry) return null
        const Form = current.type === 'move' ? MoveForm : RefundForm
        return <Form key={entry.id} data={data} entry={entry} {...form} />
      }
      case 'advance':
      case 'delete': {
        const purchase = data.purchases[current.id]
        if (!purchase) return null
        return current.type === 'advance' ? (
          <AdvanceForm data={data} purchase={purchase} {...form} />
        ) : (
          <DeletePurchaseForm purchase={purchase} {...form} />
        )
      }
    }
  }

  return (
    <Context.Provider value={setTarget}>
      {children}
      <Sheet
        open={target !== null}
        onOpenChange={(open) => {
          // Não fecha no meio do envio.
          if (!open && !busy) setTarget(null)
        }}
        title={target ? titleOf(data, target) : ''}
      >
        {target ? content(target) : null}
      </Sheet>
    </Context.Provider>
  )
}

/** `ListRow` que abre uma ação; sem `CardActions` em volta, fica só de leitura. */
export function ActionRow({
  target,
  ...row
}: Omit<ListRowProps, 'onPress'> & { target: ActionTarget | null }) {
  const open = React.useContext(Context)
  return <ListRow {...row} onPress={open && target ? () => open(target) : undefined} />
}

export function ActionButton({
  target,
  children,
  variant,
}: {
  target: ActionTarget
  children: React.ReactNode
  variant?: ButtonProps['variant']
}) {
  const open = React.useContext(Context)
  return open ? (
    <Button variant={variant} onClick={() => open(target)}>
      {children}
    </Button>
  ) : null
}
