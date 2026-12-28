import { cn } from '@/lib/utils'

/** Selo informativo, sempre com texto. Não é alvo de toque. */
export function Badge({ label, className }: { label: string; className: string }) {
  return (
    <span
      data-slot="recurrence-badge"
      className={cn(
        'fc-text-caption bg-fc-glass rounded-fc-pill inline-flex shrink-0 items-center border px-2 py-0.5 whitespace-nowrap',
        className,
      )}
    >
      {label}
    </span>
  )
}
