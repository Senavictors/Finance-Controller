'use client'

import { Button, EmptyState } from '@/components/fc'
import { ScreenHeader } from '@/components/shell'

export default function HojeError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <ScreenHeader title="Hoje" />
      <EmptyState
        title="Não deu para carregar"
        description="Seus dados continuam salvos. Tente de novo."
        action={<Button onClick={reset}>Tentar de novo</Button>}
      />
    </>
  )
}
