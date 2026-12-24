import * as React from 'react'

import { Chip } from '@/components/fc'
import type { RecentMerchant } from '@/server/modules/merchants/domain/types'

export type RecentMerchantsProps = {
  recent: readonly RecentMerchant[]
  onPick: (name: string) => void
}

/** Atalhos para quem você mais usa: toca e digita só o valor. */
export function RecentMerchants({ recent, onPick }: RecentMerchantsProps) {
  if (recent.length === 0) return null
  return (
    <div role="group" aria-label="Recentes" className="flex flex-col gap-2">
      <p className="fc-text-label text-fc-text-3">Recentes</p>
      <div className="flex flex-wrap gap-2">
        {recent.slice(0, 8).map((merchant) => (
          <Chip key={merchant.key} onPress={() => onPick(merchant.name)}>
            <span className="block max-w-40 truncate">{merchant.name}</span>
          </Chip>
        ))}
      </div>
    </div>
  )
}
