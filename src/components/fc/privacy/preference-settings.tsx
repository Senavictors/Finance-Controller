'use client'

import { Button } from '@/components/fc/button'
import { GlassCard } from '@/components/fc/glass-card'
import { ListRow } from '@/components/fc/list-row'

import type { DevicePreferences } from './preferences'
import { usePrivacy } from './privacy-provider'

const OPTIONS: ReadonlyArray<{ key: keyof DevicePreferences; label: string; detail: string }> = [
  { key: 'hidden', label: 'Ocultar valores', detail: 'Em todas as telas' },
  { key: 'hideOnBackground', label: 'Ocultar ao sair do app', detail: 'Cobre a tela' },
  { key: 'celebrations', label: 'Celebrações', detail: 'Avisos discretos de conquista' },
]

export function PreferenceSettings() {
  const preferences = usePrivacy()
  return (
    <GlassCard as="section" aria-label="Preferências" padding="none" className="mt-6 px-4 py-1">
      {OPTIONS.map(({ key, label, detail }) => (
        <ListRow
          key={key}
          title={label}
          subtitle={detail}
          trailing={
            <Button
              variant={preferences[key] ? 'primary' : 'glass'}
              aria-label={label}
              aria-pressed={preferences[key]}
              onClick={() => preferences.set(key, !preferences[key])}
            >
              {preferences[key] ? 'Ligado' : 'Desligado'}
            </Button>
          }
        />
      ))}
    </GlassCard>
  )
}
