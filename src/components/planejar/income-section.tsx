import { Money, Sensitive, SensitiveElement } from '@/components/fc/privacy/sensitive'
import Link from 'next/link'
import { Wallet } from 'lucide-react'

import {
  AmountText,
  Button,
  Chip,
  EmptyState,
  GlassCard,
  ProgressBar,
  type ProgressTone,
} from '@/components/fc'
import { Section } from '@/components/insights'
import { shortDay } from '@/lib/period'
import type { AllocationResult, PlanView } from '@/server/modules/budget'

import { fillPercent } from './marker-position'
import { ALLOCATION_STYLE, decimal1 } from './ui'

const meiTone = (pct: number): ProgressTone => (pct >= 95 ? 'out' : pct >= 80 ? 'pend' : 'iris')

export function AllocationBar({ allocation }: { allocation: AllocationResult }) {
  const { segments, overflow, shortfallCents } = allocation
  const committed = segments.reduce((sum, segment) => sum + segment.cents, 0)
  const legend = segments.filter((segment) => !(overflow && segment.key === 'RESERVE'))

  return (
    <div className="flex flex-col gap-3">
      <SensitiveElement
        role="img"
        aria-label={legend
          .map((s) => `${ALLOCATION_STYLE[s.key].label} ${decimal1(s.pct)}%`)
          .join(', ')}
        className="rounded-fc-pill bg-fc-glass-strong relative flex h-3 overflow-hidden"
      >
        {segments.map((segment) => (
          <span
            key={segment.key}
            data-segment={segment.key}
            style={{ width: `${segment.pct}%`, background: ALLOCATION_STYLE[segment.key].color }}
          />
        ))}
        {overflow ? (
          <span
            data-slot="allocation-excess"
            className="bg-fc-out absolute inset-y-0 right-0"
            style={{ width: `${fillPercent(shortfallCents, committed)}%` }}
          />
        ) : null}
      </SensitiveElement>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-2">
        {legend.map((segment) => (
          <li key={segment.key} className="flex min-w-0 flex-col gap-0.5">
            <span className="fc-text-sub text-fc-text-2 inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="rounded-fc-pill size-2 shrink-0"
                style={{ background: ALLOCATION_STYLE[segment.key].color }}
              />
              <span className="min-w-0 wrap-break-word">{ALLOCATION_STYLE[segment.key].label}</span>
            </span>
            <span className="fc-text-label text-fc-text fc-tabular">
              <Money cents={segment.cents} />
              <span className="text-fc-text-2">
                {' '}
                · <Sensitive>{decimal1(segment.pct)}%</Sensitive>
              </span>
            </span>
          </li>
        ))}
      </ul>
      {overflow ? (
        <p className="fc-text-label text-fc-out">
          falta <Money cents={shortfallCents} /> para sair do vermelho
        </p>
      ) : null}
    </div>
  )
}

export function IncomeSection({ plan }: { plan: PlanView }) {
  const { income, das, mei, allocation } = plan
  const failed = plan.unavailable.includes('INCOME')

  return (
    <Section title="Renda e alocação" hint="Para onde vai a renda deste ciclo">
      {failed ? (
        <EmptyState title="Não foi possível carregar a renda" description="Tente de novo." />
      ) : !income.configured ? (
        <EmptyState
          icon={<Wallet />}
          title="Renda não configurada"
          description="Cadastre a regra de renda para ver a previsão e a alocação."
          action={
            <Button asChild>
              <Link href="/mais">Configurar em Mais</Link>
            </Button>
          }
        />
      ) : (
        <GlassCard className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <span className="fc-text-caption text-fc-text-2 uppercase">
              Renda prevista do ciclo
            </span>
            <AmountText cents={income.totalCents} tone="neutral" className="fc-text-title" />
          </div>
          {income.events.length === 0 ? (
            <p className="fc-text-sub text-fc-text-2">Nenhum pagamento previsto neste ciclo.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {income.events.map((event) => (
                <li key={`${event.ruleName}-${event.paymentDate}`} className="flex flex-col gap-1">
                  <span className="fc-text-label text-fc-text">
                    {event.ruleName} · {event.received ? 'recebido em' : 'previsto para'}{' '}
                    {shortDay(event.paymentDate)}
                  </span>
                  <span className="fc-text-sub text-fc-text-2">
                    Base <Money cents={event.baseCents} />
                  </span>
                  {event.presentialDays > 0 ? (
                    <span className="fc-text-sub text-fc-text-2">
                      {event.presentialDays} dias presenciais × <Money cents={event.perDayCents} />{' '}
                      = <Money cents={event.additionalCents} />
                    </span>
                  ) : null}
                  <span className="fc-text-sub text-fc-text">
                    Total <Money cents={event.totalCents} />
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Link
            href="/mais"
            className="fc-text-label text-fc-iris-hi min-h-fc-touch focus-visible:outline-fc-iris rounded-fc-sm inline-flex items-center outline-none focus-visible:outline-2"
          >
            Ajustar regra de renda
          </Link>
        </GlassCard>
      )}

      {das || mei ? (
        <GlassCard className="flex flex-col gap-3">
          {das ? (
            <div>
              <Chip tone="info">
                DAS <Money cents={das.amountCents} /> · vence {shortDay(das.dueDate)}
              </Chip>
            </div>
          ) : null}
          {mei ? (
            <>
              <p className="fc-text-sub text-fc-text-2">
                Teto anual do MEI: <Money cents={mei.accumulatedCents} /> de{' '}
                <Money cents={mei.ceilingCents} /> (<Sensitive>{decimal1(mei.pct)}%</Sensitive>)
              </p>
              <ProgressBar
                label="Teto anual do MEI"
                value={mei.pct / 100}
                tone={meiTone(mei.pct)}
              />
              {mei.message ? <p className="fc-text-sub text-fc-pend">{mei.message}</p> : null}
            </>
          ) : null}
        </GlassCard>
      ) : null}

      {allocation ? (
        <GlassCard aria-label="Alocação da renda">
          <AllocationBar allocation={allocation} />
        </GlassCard>
      ) : null}
    </Section>
  )
}
