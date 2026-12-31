/**
 * Linhas dos limites do ciclo (FC2-EX-38), usadas pela Hoje e por Planejar. Só apresenta o que o
 * domínio calculou: a tela escolhe o texto e o tom, sem somar valores.
 */
import { AmountText, ProgressBar, type ProgressTone } from '@/components/fc'
import { Money } from '@/components/fc/privacy/sensitive'
import { cn } from '@/lib/utils'
import type { SpendingLimit } from '@/server/modules/budget'

type Situation = { content: React.ReactNode; className: string }

/** Ordem fixa: passou, atingido, atenção, acima do ritmo, dentro do ritmo. */
function situation(item: SpendingLimit): Situation {
  if (item.remainingCents < 0) {
    return {
      content: (
        <>
          Passou <Money cents={-item.remainingCents} />
        </>
      ),
      className: 'text-fc-out',
    }
  }
  if (item.remainingCents === 0) return { content: 'Limite atingido', className: 'text-fc-out' }
  if (item.status === 'WARN') return { content: 'Atenção', className: 'text-fc-pend' }
  if (item.pace !== null && item.pace > 1) {
    return { content: 'acima do ritmo', className: 'text-fc-pend' }
  }
  return { content: 'dentro do ritmo', className: 'text-fc-text-2' }
}

function barTone(item: SpendingLimit): ProgressTone {
  if (item.status === 'OVER') return 'out'
  if (item.status === 'WARN' || (item.pace !== null && item.pace > 1)) return 'pend'
  return 'iris'
}

/** Limite zero não tem proporção: cheia com gasto, vazia sem. */
function barValue(item: SpendingLimit): number {
  if (item.limitCents > 0) return item.spentCents / item.limitCents
  return item.status === 'OVER' ? 1 : 0
}

/** Do pai direto à raiz. */
function ancestorsOf(item: SpendingLimit, byKey: ReadonlyMap<string, SpendingLimit>) {
  const chain: SpendingLimit[] = []
  let key = item.parentKey
  while (key !== null) {
    const parent = byKey.get(key)
    if (!parent) break
    chain.push(parent)
    key = parent.parentKey
  }
  return chain
}

/** Aviso do sublimite cujo espaço depende da mãe. */
function parentNote(item: SpendingLimit, ancestors: SpendingLimit[]): string | null {
  const over = ancestors.find((ancestor) => ancestor.remainingCents < 0)
  if (over) return `${over.label} passou do limite`
  if (item.availableCents < item.remainingCents && ancestors[0]) {
    return `limitado por ${ancestors[0].label}`
  }
  return null
}

export function LimitList({
  items,
  markerAt,
  restExtra,
}: {
  items: SpendingLimit[]
  /** Dia do ciclo como posição 0..1 na barra. */
  markerAt: number
  /** Conteúdo abaixo da linha de "Lazer e outros". */
  restExtra?: React.ReactNode
}) {
  const byKey = new Map(items.map((item) => [item.key, item]))

  return (
    <ul className="flex flex-col gap-4">
      {items.map((item) => {
        const ancestors = ancestorsOf(item, byKey)
        const parent = ancestors[0]
        const note = parentNote(item, ancestors)
        const state = situation(item)
        // Sublimite mostra o que cabe nele agora, já limitado pela mãe (RN-07).
        const shownCents = parent ? item.availableCents : item.remainingCents

        return (
          <li
            key={item.key}
            data-limit={parent ? 'SUB' : item.kind}
            className={cn(
              'flex flex-col gap-1',
              parent && 'border-fc-divider ml-2 border-l pl-3',
              ancestors.length > 1 && 'ml-6',
            )}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="fc-text-body text-fc-text line-clamp-2 min-w-28 flex-1 wrap-break-word">
                {item.label}
                {parent ? <span className="sr-only">, dentro de {parent.label}</span> : null}
              </span>
              <span className="fc-text-sub text-fc-text-2 ml-auto whitespace-nowrap">
                restam{' '}
                <AmountText
                  cents={shownCents}
                  tone={shownCents < 0 ? 'out' : 'neutral'}
                  className="fc-text-label"
                />
              </span>
            </div>
            {parent ? null : (
              <ProgressBar
                label={`Usado do limite de ${item.label}`}
                value={barValue(item)}
                markerAt={item.limitCents > 0 ? markerAt : undefined}
                tone={barTone(item)}
                className="my-1"
              />
            )}
            <p className="fc-text-sub text-fc-text-2 wrap-break-word">
              <Money cents={item.spentCents} /> de <Money cents={item.limitCents} /> ·{' '}
              <span className={state.className}>{state.content}</span>
              {note ? ` · ${note}` : null}
            </p>
            {item.kind === 'REST' ? restExtra : null}
          </li>
        )
      })}
    </ul>
  )
}
