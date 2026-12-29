import { AmountText, Banner, Button, EmptyState, GlassCard, ListRow } from '@/components/fc'
import { Sensitive } from '@/components/fc/privacy/sensitive'
import { shortDay } from '@/lib/period'
import type {
  DismissedSuggestion,
  SuggestionView,
  SuggestRecurrencesResult,
} from '@/server/modules/recurring'

import { Disclosure } from './disclosure'
import { frequencyLabel, KNOWN_REASON } from './labels'

export interface SuggestionsProps {
  /** `null` quando a leitura falhou. */
  result: SuggestRecurrencesResult | null
  dismissed: DismissedSuggestion[] | null
  busyKey: string | null
  error: string | null
  /** `false` quando as contas não carregaram: não dá para abrir o formulário. */
  canCreate: boolean
  onCreate: (suggestion: SuggestionView) => void
  onDismiss: (suggestion: SuggestionView) => void
  onUndo: (chave: string) => void
  defaultOpen?: boolean
}

export function SuggestionsSection({ defaultOpen = false, ...props }: SuggestionsProps) {
  const { result, error } = props
  return (
    <section aria-label="Sugestões detectadas" className="flex min-w-0 flex-col gap-2">
      {error ? <Banner tone="out" title={error} /> : null}
      {result ? (
        <GlassCard className="py-2">
          <Disclosure title={`Sugestões (${result.sugestoes.length})`} defaultOpen={defaultOpen}>
            <SuggestionLists {...props} result={result} />
          </Disclosure>
        </GlassCard>
      ) : (
        <EmptyState title="Não foi possível carregar as sugestões" description="Tente de novo." />
      )}
    </section>
  )
}

function SuggestionLists({
  result,
  dismissed,
  busyKey,
  canCreate,
  onCreate,
  onDismiss,
  onUndo,
}: Omit<SuggestionsProps, 'result' | 'error' | 'defaultOpen'> & {
  result: SuggestRecurrencesResult
}) {
  return (
    <>
      {result.sugestoes.length === 0 ? (
        <p className="fc-text-sub text-fc-text-2">Nenhuma sugestão nova.</p>
      ) : (
        <ul className="flex flex-col">
          {result.sugestoes.map((item) => (
            <li
              key={item.chave}
              className="border-fc-divider flex min-w-0 flex-col gap-1 border-b pb-3 last:border-b-0"
            >
              <ListRow
                wrap
                divider={false}
                title={item.nome}
                subtitle={frequencyLabel(item)}
                detail={
                  <Sensitive>
                    {[item.conta, `${item.ocorrencias.length} ocorrências`]
                      .filter(Boolean)
                      .join(' · ')}
                  </Sensitive>
                }
                trailing={<AmountText cents={item.valorTipicoCents} tone="neutral" />}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="glass"
                  disabled={!canCreate || busyKey === item.chave}
                  aria-label={`Criar recorrência: ${item.nome}`}
                  onClick={() => onCreate(item)}
                >
                  Criar recorrência
                </Button>
                <Button
                  variant="ghost"
                  loading={busyKey === item.chave}
                  aria-label={`Dispensar ${item.nome}`}
                  onClick={() => onDismiss(item)}
                >
                  Dispensar
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {dismissed === null ? (
        <p className="fc-text-sub text-fc-text-2">Não foi possível carregar as dispensadas.</p>
      ) : (
        <Disclosure title={`Dispensadas (${dismissed.length})`} level={3}>
          <DismissedList items={dismissed} busyKey={busyKey} onUndo={onUndo} />
        </Disclosure>
      )}

      <Disclosure title={`Já cadastradas (${result.jaCadastradas.length})`} level={3}>
        <KnownList items={result.jaCadastradas} />
      </Disclosure>
    </>
  )
}

export function DismissedList({
  items,
  busyKey,
  onUndo,
}: {
  items: DismissedSuggestion[]
  busyKey: string | null
  onUndo: (chave: string) => void
}) {
  if (items.length === 0) {
    return <p className="fc-text-sub text-fc-text-2">Nenhuma sugestão dispensada.</p>
  }
  return (
    <ul>
      {items.map(({ chave, dismissedAt, sugestao }) => {
        const name = sugestao?.nome ?? 'Padrão que não aparece mais'
        return (
          <li key={chave} className="flex min-w-0 items-center gap-2">
            <ListRow
              wrap
              divider={false}
              className="min-w-0 flex-1"
              title={name}
              subtitle={`Dispensada em ${shortDay(dismissedAt.slice(0, 10))}`}
              trailing={
                sugestao ? (
                  <AmountText cents={sugestao.valorTipicoCents} tone="neutral" />
                ) : undefined
              }
            />
            <Button
              variant="ghost"
              loading={busyKey === chave}
              aria-label={`Desfazer dispensa: ${name}`}
              onClick={() => onUndo(chave)}
            >
              Desfazer
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

export function KnownList({ items }: { items: SuggestRecurrencesResult['jaCadastradas'] }) {
  if (items.length === 0) {
    return <p className="fc-text-sub text-fc-text-2">Nada detectado que já esteja cadastrado.</p>
  }
  return (
    <ul>
      {items.map((item) => (
        <li key={item.chave}>
          <ListRow
            wrap
            title={item.nome}
            detail={
              <Sensitive>
                {`Casou com ${KNOWN_REASON[item.casouCom.motivo]}: ${item.casouCom.nome}`}
              </Sensitive>
            }
            trailing={<AmountText cents={item.valorTipicoCents} tone="neutral" />}
          />
        </li>
      ))}
    </ul>
  )
}
