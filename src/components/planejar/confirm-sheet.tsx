'use client'

import { Button, Sheet } from '@/components/fc'
import type { ApiFailure } from '@/lib/api-errors'

import { ErrorBanner, useSubmit } from './form-kit'

export interface Confirmation {
  title: string
  description: string
  confirmLabel: string
  /** Devolve o erro da API, ou `null` quando concluiu. */
  run: () => Promise<ApiFailure | null>
}

/** Segundo passo das ações que apagam ou arquivam. `null`: fechada. */
export function ConfirmSheet({
  confirmation,
  onClose,
}: {
  confirmation: Confirmation | null
  onClose: () => void
}) {
  return (
    <Sheet
      open={confirmation !== null}
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={confirmation?.title ?? 'Confirmar'}
    >
      {confirmation ? (
        <ConfirmBody confirmation={confirmation} onClose={onClose} key={confirmation.title} />
      ) : null}
    </Sheet>
  )
}

export function ConfirmBody({
  confirmation,
  onClose,
}: {
  confirmation: Confirmation
  onClose: () => void
}) {
  const { saving, message, submit } = useSubmit()

  return (
    <div className="flex flex-col gap-4">
      <ErrorBanner message={message} title="Não foi possível concluir" />
      <p className="fc-text-body text-fc-text-2">{confirmation.description}</p>
      <Button
        variant="danger"
        size="lg"
        loading={saving}
        onClick={() =>
          void submit(async () => {
            const error = await confirmation.run()
            if (error === null) onClose()
            return error
          })
        }
      >
        {confirmation.confirmLabel}
      </Button>
      <Button variant="ghost" disabled={saving} onClick={onClose}>
        Cancelar
      </Button>
    </div>
  )
}
