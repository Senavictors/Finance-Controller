import { ListChecks, Trash2 } from 'lucide-react'

import { AmountText, Button, EmptyState, GlassCard, IconButton, ListRow } from '@/components/fc'
import { Section } from '@/components/insights'
import { formatCurrency } from '@/lib/format'
import type { BudgetBucket, BudgetCycleView, BudgetLineView } from '@/server/modules/budget'

import { BUCKET_LABEL } from './ui'

const ORDER: BudgetBucket[] = ['FIXED', 'NON_MONTHLY', 'FLEX']

export function LinesSection({
  budget,
  onCreate,
  onEdit,
  onRemove,
}: {
  budget: BudgetCycleView | null
  onCreate: () => void
  onEdit: (line: BudgetLineView) => void
  onRemove: (line: BudgetLineView) => void
}) {
  return (
    <Section title="Linhas do orçamento" hint="Fixas, não mensais e categorias vigiadas">
      {!budget ? (
        <EmptyState title="Não foi possível carregar as linhas" description="Tente de novo." />
      ) : budget.lines.length === 0 ? (
        <EmptyState
          icon={<ListChecks />}
          title="Nenhuma linha"
          description="Marque categorias fixas para elas não contarem no Flex."
          action={<Button onClick={onCreate}>Nova linha</Button>}
        />
      ) : (
        <>
          {ORDER.map((bucket) => {
            const lines = budget.lines.filter((line) => line.bucket === bucket)
            if (lines.length === 0) return null
            return (
              <GlassCard key={bucket} padding="none" className="px-4 py-2">
                <h3 className="fc-text-caption text-fc-text-2 pt-2 uppercase">
                  {BUCKET_LABEL[bucket]}
                </h3>
                <ul>
                  {lines.map((line) => (
                    <li
                      key={line.id}
                      className="border-fc-divider flex items-center gap-1 border-b last:border-b-0"
                    >
                      <ListRow
                        divider={false}
                        className="min-w-0 flex-1"
                        title={line.label}
                        subtitle={
                          bucket === 'NON_MONTHLY'
                            ? `por ano · ${formatCurrency(line.cyclePlannedCents)} no ciclo`
                            : undefined
                        }
                        trailing={<AmountText cents={line.plannedCents} tone="neutral" />}
                        onPress={() => onEdit(line)}
                      />
                      <IconButton
                        variant="ghost"
                        label={`Remover ${line.label}`}
                        icon={<Trash2 className="size-4" />}
                        onClick={() => onRemove(line)}
                      />
                    </li>
                  ))}
                </ul>
              </GlassCard>
            )
          })}
          <Button variant="glass" onClick={onCreate}>
            Nova linha
          </Button>
        </>
      )}
    </Section>
  )
}
