'use client' // Error boundary do Next: precisa ser Client Component.

import { CreditCard } from 'lucide-react'

import { Button, EmptyState } from '@/components/fc'
import { ScreenHeader } from '@/components/shell'

/** Falha ao ler os dados da tela Cartões. A mensagem do erro não é exibida nem registrada. */
export default function CartoesError({ retry }: { retry: () => void }) {
  return (
    <>
      <ScreenHeader title="Cartões" />
      <div role="alert">
        <EmptyState
          icon={<CreditCard />}
          title="Não deu para carregar os cartões"
          description="Seus dados não foram alterados."
          action={<Button onClick={() => retry()}>Tentar de novo</Button>}
        />
      </div>
    </>
  )
}
