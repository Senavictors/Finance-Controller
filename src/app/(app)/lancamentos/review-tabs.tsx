import Link from 'next/link'

import { Button } from '@/components/fc'

/** Segmentos "Todos | Inbox N" de Lançamentos (são rotas, por isso links). */
export function ReviewTabs({ active, pending }: { active: 'all' | 'inbox'; pending: number }) {
  const tabs = [
    { key: 'all', href: '/lancamentos', label: 'Todos' },
    {
      key: 'inbox',
      href: '/lancamentos/inbox',
      label: pending > 0 ? `Inbox ${pending}` : 'Inbox',
    },
  ] as const

  return (
    <nav aria-label="Visão dos lançamentos" className="grid grid-cols-2 gap-2">
      {tabs.map((tab) => (
        <Button key={tab.key} asChild variant={tab.key === active ? 'glass' : 'ghost'}>
          <Link href={tab.href} aria-current={tab.key === active ? 'page' : undefined}>
            {tab.label}
          </Link>
        </Button>
      ))}
    </nav>
  )
}
