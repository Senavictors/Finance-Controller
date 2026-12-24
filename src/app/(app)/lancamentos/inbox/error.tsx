'use client'

import { Button, EmptyState } from '@/components/fc'

export default function InboxError({ reset }: { reset: () => void }) {
  return (
    <EmptyState
      title="Não foi possível abrir o Inbox"
      description="Confira sua conexão e tente de novo."
      action={<Button onClick={reset}>Tentar de novo</Button>}
    />
  )
}
