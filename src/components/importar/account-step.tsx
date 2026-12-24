import Link from 'next/link'
import { ChevronRight, Wallet } from 'lucide-react'

import { Button, EmptyState, GlassCard, ListRow } from '@/components/fc'
import { BrandIcon } from '@/lib/brands'

import type { ImportAccountOption } from './api-types'

export function destinationLabel(type: ImportAccountOption['type']): string {
  return type === 'CREDIT_CARD' ? 'Fatura do cartão' : 'Extrato da conta'
}

export function AccountStep({
  accounts,
  onSelect,
}: {
  accounts: ImportAccountOption[]
  onSelect: (id: string) => void
}) {
  if (accounts.length === 0) {
    return (
      <EmptyState
        icon={<Wallet />}
        title="Nenhuma conta ainda"
        description="Cadastre a conta ou o cartão antes de importar o arquivo."
        action={
          <Button asChild>
            <Link href="/mais/contas">Criar conta</Link>
          </Button>
        }
      />
    )
  }

  return (
    <GlassCard padding="none" className="px-4 py-1">
      <ul>
        {accounts.map((account) => (
          <li key={account.id} className="border-fc-divider border-b last:border-b-0">
            <ListRow
              divider={false}
              onPress={() => onSelect(account.id)}
              leading={
                <BrandIcon
                  brandKey={account.issuerKey}
                  fallbackLabel={account.name}
                  size={40}
                  radius="md"
                />
              }
              title={account.name}
              subtitle={destinationLabel(account.type)}
              trailing={<ChevronRight aria-hidden="true" className="text-fc-text-3 size-5" />}
            />
          </li>
        ))}
      </ul>
    </GlassCard>
  )
}
