'use client'

import * as React from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { X } from 'lucide-react'

import { cn } from '@/lib/utils'
import { Button } from '@/components/fc/button'
import { IconButton } from '@/components/fc/icon-button'
import { COMPACT_VIEWPORT_PX, useKeyboardInset } from '@/components/fc/motion/use-keyboard-inset'
import { useFormDirty } from '@/components/fc/motion/use-form-dirty'
import { useSheetDrag } from '@/components/fc/motion/use-sheet-drag'

export type SheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  children: React.ReactNode
  /** `auto`: altura do conteúdo; `tall`: quase a tela inteira. */
  snap?: 'auto' | 'tall'
  className?: string
  /** Alterações fora de campos (chips, listas). Campos de formulário são detectados sozinhos. */
  dirty?: boolean
  /** Ações fixas abaixo do corpo rolável. */
  footer?: React.ReactNode
  /** Sobe o sheet acima do teclado virtual (`visualViewport`). */
  avoidKeyboard?: boolean
}

/**
 * Bottom sheet sobre Base UI Dialog. Fecha com Esc, toque no scrim, botão Fechar ou arrasto
 * da alça/cabeçalho. Com formulário alterado, nenhum deles fecha direto: aparece a confirmação
 * "Descartar alterações?". Quem controla continua fechando por `open` (ex.: depois de salvar).
 * O Dialog prende o foco e o devolve ao elemento de origem ao fechar.
 */
export function Sheet({
  open,
  onOpenChange,
  title,
  children,
  snap = 'auto',
  className,
  dirty = false,
  footer,
  avoidKeyboard = false,
}: SheetProps) {
  const keyboard = useKeyboardInset(open && avoidKeyboard)
  const [confirming, setConfirming] = React.useState(false)
  const { ref: dirtyRef, isDirty } = useFormDirty(open)
  if (!open && confirming) setConfirming(false)

  // Pouca altura com o teclado: o rodapé fixo cobriria o campo, então rola junto do conteúdo.
  const footerScrolls = keyboard !== null && keyboard.height < COMPACT_VIEWPORT_PX
  const footerSlot = footer ? (
    <div
      data-slot="sheet-footer"
      className={cn(
        'border-fc-divider border-t pt-3',
        footerScrolls
          ? 'mt-3'
          : 'px-fc-gutter shrink-0 pb-[calc(var(--fc-space-4)+env(safe-area-inset-bottom))] in-data-keyboard:pb-3',
      )}
    >
      {footer}
    </div>
  ) : null

  /** `false`: há alteração e a confirmação foi aberta no lugar de fechar. */
  const requestClose = () => {
    if (dirty || isDirty()) {
      setConfirming(true)
      return false
    }
    onOpenChange(false)
    return true
  }
  const { popupRef, backdropRef, headerHandlers } = useSheetDrag(open, requestClose)
  const setPopup = React.useCallback(
    (node: HTMLDivElement | null) => {
      popupRef.current = node
      const cleanup = dirtyRef(node)
      return () => {
        popupRef.current = null
        cleanup?.()
      }
    },
    [popupRef, dirtyRef],
  )

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next, details) => {
        if (next) return onOpenChange(true)
        // Esc com a confirmação aberta volta à edição.
        if (confirming && details.reason === 'escape-key') {
          details.cancel()
          setConfirming(false)
        } else if (!requestClose()) {
          details.cancel()
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop
          ref={backdropRef}
          data-slot="sheet-scrim"
          className="fc-sheet-backdrop bg-fc-scrim fixed inset-0 z-(--fc-z-scrim)"
        />
        <Dialog.Popup
          ref={setPopup}
          aria-modal="true"
          data-slot="sheet"
          data-snap={snap}
          data-keyboard={keyboard ? true : undefined}
          style={
            keyboard
              ? ({
                  '--fc-sheet-kb': `${keyboard.inset}px`,
                  '--fc-sheet-visible': `${keyboard.height}px`,
                } as React.CSSProperties)
              : undefined
          }
          className={cn(
            'fc-sheet-popup fc-glass-surface fc-blur-sheet fixed inset-x-0 bottom-0 z-(--fc-z-sheet)',
            'mx-auto flex w-full max-w-lg flex-col outline-none',
            'rounded-t-fc-sheet border-fc-rim bg-fc-glass-sheet shadow-fc-float border border-b-0',
            snap === 'tall'
              ? 'h-[calc(100dvh-env(safe-area-inset-top)-var(--fc-space-8))]'
              : 'max-h-[85dvh]',
            // Teclado virtual aberto: ancora no fim da área visível e cabe nela.
            'data-keyboard:bottom-(--fc-sheet-kb) data-keyboard:max-h-[calc(var(--fc-sheet-visible)-var(--fc-space-2))]',
            snap === 'tall' && 'data-keyboard:h-[calc(var(--fc-sheet-visible)-var(--fc-space-2))]',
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
          {confirming ? (
            <div
              role="alert"
              data-slot="sheet-discard"
              className="border-fc-divider px-fc-gutter flex shrink-0 flex-wrap items-center gap-2 border-b py-3"
            >
              <p className="fc-text-label text-fc-text w-full">Descartar alterações?</p>
              <Button variant="glass" autoFocus onClick={() => setConfirming(false)}>
                Continuar editando
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirming(false)
                  onOpenChange(false)
                }}
              >
                Descartar
              </Button>
            </div>
          ) : null}
          <div
            data-slot="sheet-body"
            className={cn(
              'px-fc-gutter min-h-0 flex-1 overflow-y-auto overscroll-contain pt-2',
              footer ? 'pb-3' : 'pb-[calc(var(--fc-space-4)+env(safe-area-inset-bottom))]',
            )}
          >
            {children}
            {footerScrolls ? footerSlot : null}
          </div>
          {footerScrolls ? null : footerSlot}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
