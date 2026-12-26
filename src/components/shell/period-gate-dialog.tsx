'use client'

import { useEffect, useRef, useState } from 'react'

import { Button, Sheet, toast } from '@/components/fc'
import { registerPeriodHandlers } from '@/lib/period-fetch'

/** Confirmação "Gravar mesmo assim" das escritas em período já conferido (FC2-EX-19). */
export function PeriodGateDialog() {
  const [message, setMessage] = useState<string | null>(null)
  const answer = useRef<((confirmed: boolean) => void) | null>(null)

  useEffect(
    () =>
      registerPeriodHandlers({
        confirm: (text) =>
          new Promise((resolve) => {
            // Um pedido novo encerra o anterior como recusado.
            answer.current?.(false)
            answer.current = resolve
            setMessage(text)
          }),
        notify: (text) => toast({ message: text, tone: 'warning', duration: null }),
      }),
    [],
  )

  function close(confirmed: boolean) {
    answer.current?.(confirmed)
    answer.current = null
    setMessage(null)
  }

  return (
    <Sheet
      open={message !== null}
      onOpenChange={(open) => {
        if (!open) close(false)
      }}
      title="Período já conferido"
    >
      <div className="flex flex-col gap-3">
        <p className="fc-text-body text-fc-text">{message}</p>
        <p className="fc-text-sub text-fc-text-2">
          Se gravar, refaça a conferência da conta depois.
        </p>
        <Button size="lg" onClick={() => close(true)}>
          Gravar mesmo assim
        </Button>
        <Button variant="ghost" onClick={() => close(false)}>
          Cancelar
        </Button>
      </div>
    </Sheet>
  )
}
