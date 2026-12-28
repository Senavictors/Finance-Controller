'use client'

import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'

import { cn } from '@/lib/utils'

/** Bloco recolhível: nasce fechado e o botão anuncia o estado em `aria-expanded`. */
export function Disclosure({
  title,
  level = 2,
  defaultOpen = false,
  children,
}: {
  title: string
  level?: 2 | 3
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  const Heading = level === 2 ? 'h2' : 'h3'

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Heading className={level === 2 ? 'fc-text-h2' : 'fc-text-label'}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((value) => !value)}
          className="min-h-fc-touch rounded-fc-sm text-fc-text focus-visible:outline-fc-iris flex w-full items-center justify-between gap-3 text-left outline-none focus-visible:outline-2"
        >
          <span className="min-w-0">{title}</span>
          <ChevronDown
            aria-hidden="true"
            className={cn('text-fc-text-2 size-5 shrink-0', open && 'rotate-180')}
          />
        </button>
      </Heading>
      <div id={id} hidden={!open} className={open ? 'flex min-w-0 flex-col gap-2' : undefined}>
        {open ? children : null}
      </div>
    </div>
  )
}
