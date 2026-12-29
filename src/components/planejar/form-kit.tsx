'use client'

import { useRef, useState } from 'react'

import { Banner, blockIllegibleMoney, useRevealError } from '@/components/fc'
import { placeErrors, type ApiFailure, type FieldErrors, type PlacedErrors } from '@/lib/api-errors'

const NO_ERRORS: PlacedErrors = { fields: {}, message: null }

/**
 * Envia uma vez por vez: o botão fica bloqueado e um segundo toque é ignorado. O erro volta por
 * campo (`fieldMap`: nome no corpo da API -> campo do formulário) e é trazido à vista.
 */
export function useSubmit(fieldMap: Readonly<Record<string, string>> = {}) {
  const running = useRef(false)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<PlacedErrors>(NO_ERRORS)
  const formRef = useRevealError<HTMLFormElement>(failure)

  /** Validação da própria tela. */
  const fail = (fields: FieldErrors, message: string | null = null) =>
    setFailure({ fields, message })

  async function submit(send: () => Promise<string | ApiFailure | null>) {
    if (running.current || blockIllegibleMoney(formRef.current)) return
    running.current = true
    setSaving(true)
    setFailure(NO_ERRORS)
    try {
      const result = await send()
      if (typeof result === 'string') fail({}, result)
      else if (result) setFailure(placeErrors(result, fieldMap))
    } finally {
      running.current = false
      setSaving(false)
    }
  }
  return { saving, errors: failure.fields, message: failure.message, fail, submit, formRef }
}

export function ErrorBanner({
  message,
  title = 'Não foi possível salvar',
}: {
  message: string | null
  title?: string
}) {
  return message ? (
    <Banner tone="out" title={title}>
      {message}
    </Banner>
  ) : null
}
