'use client'

import * as React from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { X } from 'lucide-react'

import { cn } from '@/lib/utils'
import { IconButton } from '@/components/fc/icon-button'
import { useSheetDrag } from '@/components/fc/motion/use-sheet-drag'

export type SheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  children: React.ReactNode
  /** `auto`: altura do conteúdo; `tall`: quase a tela inteira. */
  snap?: 'auto' | 'tall'
  className?: string
}

/**
 * Bottom sheet sobre Base UI Dialog. Fecha com Esc, toque no scrim ou arrasto para baixo
 * (alça/cabeçalho, ou o corpo quando está no topo da rolagem; ver `useSheetDrag`). O Dialog
 * prende o foco e o devolve ao elemento de origem ao fechar.
 */
export function Sheet({
  open,
  onOpenChange,
  title,
  children,
  snap = 'auto',
  className,
}: SheetProps) {
  const { popupRef, backdropRef, bodyRef, headerHandlers } = useSheetDrag(open, onOpenChange)

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop
          ref={backdropRef}
          data-slot="sheet-scrim"
          className="fc-sheet-backdrop bg-fc-scrim fixed inset-0 z-(--fc-z-scrim)"
        />
        <Dialog.Popup
          ref={popupRef}
          data-slot="sheet"
          data-snap={snap}
          className={cn(
            'fc-sheet-popup fc-glass-surface fc-blur-sheet fixed inset-x-0 bottom-0 z-(--fc-z-sheet)',
            'mx-auto flex w-full max-w-lg flex-col outline-none',
            'rounded-t-fc-sheet border-fc-rim bg-fc-glass-sheet shadow-fc-float border border-b-0',
            snap === 'tall'
              ? 'h-[calc(100dvh-env(safe-area-inset-top)-var(--fc-space-8))]'
              : 'max-h-[85dvh]',
            className,
          )}
        >
          <div
            data-slot="sheet-drag-zone"
            {...headerHandlers}
            className="shrink-0 cursor-grab touch-none select-none active:cursor-grabbing"
          >
            <div
              aria-hidden="true"
              className="rounded-fc-pill bg-fc-text-3 mx-auto mt-2 h-1 w-10"
            />
            <div className="min-h-fc-touch pl-fc-gutter flex items-center justify-between gap-3 pt-2 pr-2">
              <Dialog.Title className="fc-text-h2 text-fc-text min-w-0 truncate">
                {title}
              </Dialog.Title>
              <Dialog.Close
                render={
                  <IconButton variant="ghost" label="Fechar" icon={<X className="size-5" />} />
                }
              />
            </div>
          </div>
          <div
            ref={bodyRef}
            data-slot="sheet-body"
            className="px-fc-gutter min-h-0 flex-1 overflow-y-auto overscroll-contain pt-2 pb-[calc(var(--fc-space-4)+env(safe-area-inset-bottom))]"
          >
            {children}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
