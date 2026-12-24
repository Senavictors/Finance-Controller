'use client'

import { Eye, EyeOff } from 'lucide-react'

import { Button } from '@/components/fc/button'

import { usePrivacy } from './privacy-provider'

/** Olho do cabeçalho: oculta ou mostra os valores em todo o app. */
export function PrivacyToggle() {
  const { hidden, set } = usePrivacy()
  const Icon = hidden ? EyeOff : Eye
  return (
    <Button
      variant="glass"
      size="icon"
      aria-label="Ocultar valores"
      aria-pressed={hidden}
      onClick={() => set('hidden', !hidden)}
    >
      <Icon aria-hidden="true" className="size-5" />
    </Button>
  )
}
