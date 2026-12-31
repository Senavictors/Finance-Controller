'use client'

/**
 * Botão do cartão e sheet "Gastos de transporte" (FC2-EX-37): resposta otimista, um envio por
 * item de cada vez e "Desfazer" no toast. O sucesso revalida `/hoje` pela própria ação.
 */
import * as React from 'react'

import { Button, Sheet, toast } from '@/components/fc'
import type { TransportItem } from '@/server/modules/transport'

import { markTransportPurposeAction } from '../transport-actions'
import { TransportList } from './transport-list'
import { PURPOSE_LABEL, applyChanges, type PurposeChange, type SheetTab } from './transport-view'

function useMarking(items: readonly TransportItem[]) {
  const [optimistic, addOptimistic] = React.useOptimistic(items, applyChanges)
  const [, startTransition] = React.useTransition()
  // A ref barra o segundo toque antes de qualquer renderização; o estado desenha.
  const inFlight = React.useRef(new Set<string>())
  const [busy, setBusy] = React.useState<ReadonlySet<string>>(new Set<string>())

  const send = (changes: PurposeChange[], message: string, undoable: boolean) => {
    if (changes.some((change) => inFlight.current.has(change.id))) {
      // O "Desfazer" some ao ser tocado: sem este aviso o pedido sumiria calado.
      if (!undoable) toast({ tone: 'warning', message: 'Ainda salvando. Toque no chip de novo.' })
      return
    }
    for (const change of changes) inFlight.current.add(change.id)
    setBusy(new Set(inFlight.current))

    startTransition(async () => {
      addOptimistic(changes)
      try {
        const result = await markTransportPurposeAction({ items: changes })
        if (!result.ok) {
          toast({ tone: 'error', message: result.error })
        } else if (undoable && result.changed.length > 0) {
          const back = result.changed.map(({ id, previous }) => ({ id, purpose: previous }))
          toast({
            tone: 'success',
            message,
            action: { label: 'Desfazer', onPress: () => send(back, '', false) },
          })
        } else if (!undoable) {
          toast({ message: 'Marcação desfeita' })
        }
      } catch {
        toast({ tone: 'error', message: 'Não foi possível salvar. Verifique a conexão.' })
      } finally {
        for (const change of changes) inFlight.current.delete(change.id)
        setBusy(new Set(inFlight.current))
      }
    })
  }

  return {
    items: optimistic,
    busy,
    mark: (change: PurposeChange) =>
      send(
        [change],
        change.purpose ? `Marcado como ${PURPOSE_LABEL[change.purpose]}` : 'Marcação removida',
        true,
      ),
    accept: (changes: PurposeChange[]) =>
      send(
        changes,
        changes.length === 1 ? '1 gasto marcado' : `${changes.length} gastos marcados`,
        true,
      ),
  }
}

export function TransportSheet({
  items,
  pendingCount,
  explainAllowance,
}: {
  items: readonly TransportItem[]
  pendingCount: number
  explainAllowance: boolean
}) {
  const [open, setOpen] = React.useState(false)
  const [tab, setTab] = React.useState<SheetTab>('pending')
  const marking = useMarking(items)

  return (
    <>
      <Button
        variant="glass"
        onClick={() => {
          setTab(pendingCount > 0 ? 'pending' : 'all')
          setOpen(true)
        }}
      >
        {pendingCount === 0
          ? 'Ver gastos'
          : `Marcar ${pendingCount} ${pendingCount === 1 ? 'gasto' : 'gastos'}`}
      </Button>
      <Sheet open={open} onOpenChange={setOpen} title="Gastos de transporte" snap="tall">
        <TransportList
          items={marking.items}
          tab={tab}
          onTab={setTab}
          busy={marking.busy}
          onMark={marking.mark}
          onAccept={marking.accept}
          explainAllowance={explainAllowance}
        />
      </Sheet>
    </>
  )
}
