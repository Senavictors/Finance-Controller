'use client'

import * as React from 'react'

import { shouldOpenCapture } from '@/components/capture/shortcuts'

type CaptureContextValue = {
  isOpen: boolean
  open: () => void
  close: () => void
  setOpen: (open: boolean) => void
}

const CaptureContext = React.createContext<CaptureContextValue | null>(null)

/** Estado da sheet de captura global: FAB `+`, `/` e Cmd/Ctrl+K. */
export function CaptureProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setOpen] = React.useState(false)
  const openerRef = React.useRef<HTMLElement | null>(null)

  const open = React.useCallback(() => {
    openerRef.current = document.activeElement as HTMLElement | null
    setOpen(true)
  }, [])

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!shouldOpenCapture(event, isOpen)) return
      event.preventDefault()
      open()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, open])

  // A sheet foca o campo antes de o Dialog anotar a origem; a devolução do foco é feita aqui.
  React.useEffect(() => {
    const opener = openerRef.current
    if (isOpen || !opener) return
    openerRef.current = null
    queueMicrotask(() => {
      if (opener.isConnected) opener.focus({ preventScroll: true })
    })
  }, [isOpen])

  const value = React.useMemo<CaptureContextValue>(
    () => ({ isOpen, open, close: () => setOpen(false), setOpen }),
    [isOpen, open],
  )

  return <CaptureContext.Provider value={value}>{children}</CaptureContext.Provider>
}

export function useCapture(): CaptureContextValue {
  const context = React.useContext(CaptureContext)
  if (!context) throw new Error('useCapture deve ser usado dentro de <CaptureProvider>')
  return context
}
