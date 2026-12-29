'use client'

import * as React from 'react'

/**
 * Fileira de períodos que abre com o chip ativo (`aria-current`) à vista. O ajuste é só de
 * `scrollLeft`, sem animação, e não rola a página.
 */
export function PeriodNav({
  activeKey,
  children,
}: {
  activeKey: string
  children: React.ReactNode
}) {
  const ref = React.useRef<HTMLElement>(null)
  React.useLayoutEffect(() => {
    const nav = ref.current
    const active = nav?.querySelector('[aria-current]')
    if (!nav || !active) return
    const box = nav.getBoundingClientRect()
    const chip = active.getBoundingClientRect()
    if (chip.right > box.right) nav.scrollLeft += chip.right - box.right
    else if (chip.left < box.left) nav.scrollLeft -= box.left - chip.left
  }, [activeKey])
  return (
    <nav ref={ref} aria-label="Período" className="flex gap-2 overflow-x-auto pb-1">
      {children}
    </nav>
  )
}
