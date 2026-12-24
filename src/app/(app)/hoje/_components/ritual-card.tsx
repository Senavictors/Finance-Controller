import Link from 'next/link'

import { Button, GlassCard } from '@/components/fc'
import type { RitualView } from '@/server/modules/ritual/application/get-ritual'

/** Sequência e fila de revisão. Sem textos de perda (RN-01). */
export function RitualCard({ ritual }: { ritual: RitualView }) {
  const { streak, weekDone, pendingReview } = ritual
  return (
    <GlassCard
      as="section"
      aria-label="Ritual do dia"
      className="mt-4 flex items-center justify-between gap-3"
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="fc-text-body text-fc-text">
          {streak === 0
            ? 'Recomeçando: dia 1'
            : `${streak} ${streak === 1 ? 'dia' : 'dias'} em sequência`}
        </p>
        <p className="fc-text-sub text-fc-text-2">
          {weekDone} de 7 dias em dia ·{' '}
          {pendingReview === 0 ? 'nada para revisar' : `${pendingReview} para revisar`}
        </p>
      </div>
      {pendingReview > 0 ? (
        <Button asChild variant="glass">
          <Link href="/lancamentos/inbox">Revisar</Link>
        </Button>
      ) : null}
    </GlassCard>
  )
}
