'use client'

import { useRef, useState } from 'react'

import { Banner } from '@/components/fc'

/** Envia uma vez por vez: o botão fica bloqueado e um segundo toque é ignorado. */
export function useSubmit() {
  const running = useRef(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function submit(send: () => Promise<string | null>) {
    if (running.current) return
    running.current = true
    setSaving(true)
    setMessage(null)
    try {
      setMessage(await send())
    } finally {
      running.current = false
      setSaving(false)
    }
  }
  return { saving, message, setMessage, submit }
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
