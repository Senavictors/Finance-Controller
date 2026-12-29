/**
 * Apresentação da tela Cartões (FC2-F3-06). A seleção de cartão e fatura é feita por links e
 * tudo vem pronto de `getCardOverview`. As ações (FC2-F3-08) são ilhas de cliente, ligadas
 * quando `actions` é informado.
 */
import { Sensitive } from '@/components/fc/privacy/sensitive'
import * as React from 'react'
import Link from 'next/link'
import { ChevronRight, CreditCard, Settings2 } from 'lucide-react'

import {
  AmountText,
  Banner,
  Button,
  EmptyState,
  GlassCard,
  ListRow,
  ProgressBar,
  REFUND_SITUATION_LABEL,
  RefundTag,
  ReturnedDetail,
} from '@/components/fc'
import { Section, Stat } from '@/components/insights'
import { cn } from '@/lib/utils'
import type { CardOverview, OverviewStatement } from '@/server/modules/cards'
import type { ExpenseRefundSummary } from '@/server/modules/ledger'

import type { ActionsData } from '../actions-ui'
import {
  cardHref,
  dayMonth,
  entryView,
  fullDay,
  limitPercent,
  limitTone,
  monthYear,
  statementBadge,
  statementTitle,
  type CardOption,
  type StatusTone,
} from '../cartoes-ui'
import { ActionButton, ActionRow, CardActions } from './card-actions'

const ACCOUNTS_HREF = '/mais/contas'

const FOCUS =
  'outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fc-iris'

const STATUS_CLASS: Record<StatusTone, string> = {
  neutral: 'border-fc-rim text-fc-text-2',
  info: 'border-fc-info/30 bg-fc-info/10 text-fc-info',
  pend: 'border-fc-pend/30 bg-fc-pend/10 text-fc-pend',
  in: 'border-fc-in/30 bg-fc-in/10 text-fc-in',
}

export function NoCards() {
  return (
    <EmptyState
      icon={<CreditCard />}
      title="Nenhum cartão"
      description="Cadastre um cartão de crédito para acompanhar faturas, limite e parcelas."
      action={
        <Button asChild>
          <Link href={ACCOUNTS_HREF}>Cadastrar em Contas</Link>
        </Button>
      }
    />
  )
}

export function CardNotConfigured({ name }: { name: string }) {
  return (
    <EmptyState
      icon={<Settings2 />}
      title="Falta configurar o cartão"
      description={`Informe limite, dia de fechamento e dia de vencimento de ${name} em Mais > Contas.`}
      action={
        <Button asChild>
          <Link href={ACCOUNTS_HREF}>Configurar em Contas</Link>
        </Button>
      }
    />
  )
}

export function CardStrip({
  cards,
  selectedId,
}: {
  cards: readonly CardOption[]
  selectedId: string
}) {
  return (
    <nav aria-label="Cartões" className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1">
      {cards.map((card) => {
        const selected = card.id === selectedId
        return (
          <Link
            key={card.id}
            href={cardHref(card.id)}
            aria-current={selected ? 'page' : undefined}
            className={cn(
              'rounded-fc-md min-h-fc-touch flex w-48 shrink-0 snap-start items-center gap-3 border px-4 py-3',
              FOCUS,
              selected ? 'border-fc-iris bg-fc-iris-soft' : 'border-fc-rim bg-fc-glass',
            )}
          >
            <CreditCard aria-hidden="true" className="text-fc-text-2 size-5 shrink-0" />
            <span className="flex min-w-0 flex-col">
              <span className="fc-text-label text-fc-text line-clamp-2 wrap-break-word">
                {card.name}
              </span>
              <span className="fc-text-sub text-fc-text-2">
                {card.closingDay && card.dueDay
                  ? `fecha ${card.closingDay} · vence ${card.dueDay}`
                  : 'a configurar'}
              </span>
            </span>
          </Link>
        )
      })}
    </nav>
  )
}

function StatementAmount({
  statement,
  size,
}: {
  statement: Pick<OverviewStatement, 'total'>
  size?: 'hero'
}) {
  const credit = statement.total < 0
  return (
    <AmountText
      cents={statement.total}
      size={size}
      tone={credit ? 'in' : 'neutral'}
      className={size ? undefined : 'fc-text-label'}
    />
  )
}

/** Recorrência ainda não cobrada: aparece à parte, fora do total e do em aberto. */
function Predicted({ cents }: { cents: number }) {
  if (cents <= 0) return null
  return (
    <p data-slot="predicted" className="fc-text-sub text-fc-text-2 flex justify-between gap-3">
      <span>Previsto até o fechamento</span>
      <AmountText cents={cents} tone="neutral" className="fc-text-sub" />
    </p>
  )
}

function StatementHero({ overview }: { overview: CardOverview }) {
  const statement = overview.current
  const selected = statement.statementKey === overview.selected.statement.statementKey
  const badge = statementBadge(statement)
  return (
    <GlassCard as="section" variant="strong" padding="lg" className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="fc-text-h2 text-fc-text">
          {statementTitle(statement.dueDate, overview.today)}
        </h2>
        <span
          className={cn(
            'fc-text-caption rounded-fc-pill shrink-0 border px-3 py-1 uppercase',
            STATUS_CLASS[badge.tone],
          )}
        >
          {badge.label}
        </span>
      </div>
      <div className="flex flex-col gap-1">
        <StatementAmount statement={statement} size="hero" />
        {statement.total < 0 ? <p className="fc-text-sub text-fc-in">Crédito a seu favor</p> : null}
        {badge.due ? (
          <p className={cn('fc-text-label', badge.dueLate ? 'text-fc-pend' : 'text-fc-text-2')}>
            {badge.due}
          </p>
        ) : null}
      </div>
      {statement.paid > 0 ? (
        <div className="flex flex-wrap gap-4">
          <Stat label="Pago" cents={statement.paid} tone="in" />
          <Stat label="Em aberto" cents={statement.open} />
        </div>
      ) : null}
      <Predicted cents={statement.predicted} />
      <dl className="fc-text-sub grid grid-cols-2 gap-4">
        <div>
          <dt className="text-fc-text-3">Fecha em</dt>
          <dd className="text-fc-text">{fullDay(statement.closingDate)}</dd>
        </div>
        <div>
          <dt className="text-fc-text-3">Vence em</dt>
          <dd className="text-fc-text">{fullDay(statement.dueDate)}</dd>
        </div>
      </dl>
      {statement.id && statement.open > 0 ? (
        <ActionButton target={{ type: 'pay', statementKey: statement.statementKey }}>
          Pagar fatura
        </ActionButton>
      ) : null}
      <Button asChild variant="glass">
        <Link
          href={cardHref(overview.summary.accountId, statement.statementKey)}
          aria-current={selected ? 'true' : undefined}
        >
          Ver compras
        </Link>
      </Button>
    </GlassCard>
  )
}

function LinkRow({
  href,
  title,
  subtitle,
  trailing,
  current,
}: {
  href: string
  title: string
  subtitle: string
  trailing: React.ReactNode
  current?: boolean
}) {
  return (
    <Link
      href={href}
      aria-current={current ? 'true' : undefined}
      className={cn('border-fc-divider block border-b last:border-b-0', FOCUS)}
    >
      <ListRow
        divider={false}
        title={title}
        subtitle={subtitle}
        trailing={
          <span className="flex items-center gap-2">
            {trailing}
            <ChevronRight aria-hidden="true" className="text-fc-text-3 size-4" />
          </span>
        }
      />
    </Link>
  )
}

/** Um único resumo das faturas anteriores em aberto, logo depois da fatura atual. */
function OpenPrevious({ overview }: { overview: CardOverview }) {
  const { statements, openTotal } = overview.openPrevious
  const count = statements.length
  if (count === 0) return null
  const selectedKey = overview.selected.statement.statementKey
  const title =
    count === 1 ? '1 fatura anterior em aberto' : `${count} faturas anteriores em aberto`
  // A lista vem da mais recente para a mais antiga: a próxima a pagar é a mais antiga.
  const next = statements[count - 1]!
  const list = (
    <GlassCard padding="none" className="px-4 py-1">
      {statements.map((statement) => (
        <LinkRow
          key={statement.id}
          href={cardHref(overview.summary.accountId, statement.statementKey)}
          current={statement.statementKey === selectedKey}
          title={statementTitle(statement.dueDate, overview.today)}
          subtitle={`${statementBadge(statement).due} · ver compras`}
          trailing={<AmountText cents={statement.open} tone="neutral" className="fc-text-label" />}
        />
      ))}
    </GlassCard>
  )
  return (
    <section data-slot="open-previous" aria-label={title} className="flex min-w-0 flex-col gap-2">
      <Banner tone="pend" title={title}>
        <p className="flex flex-wrap items-center gap-x-1">
          <span>Total em aberto</span>
          <AmountText cents={openTotal} tone="neutral" className="fc-text-label" />
        </p>
        <p>
          Próxima a pagar: vencimento {fullDay(next.dueDate)}, {statementBadge(next).due}
        </p>
      </Banner>
      <ActionButton target={{ type: 'pay', statementKey: next.statementKey }} variant="glass">
        Pagar fatura de {fullDay(next.dueDate)}
      </ActionButton>
      {count === 1 ? (
        list
      ) : (
        <details open={statements.some((s) => s.statementKey === selectedKey)}>
          <summary
            className={cn(
              'fc-text-label text-fc-iris-hi min-h-fc-touch flex cursor-pointer items-center',
              FOCUS,
            )}
          >
            Ver as {count} faturas
          </summary>
          {list}
        </details>
      )}
    </section>
  )
}

function LimitCard({ overview }: { overview: CardOverview }) {
  const { summary, days } = overview
  const percent = limitPercent(summary.used, summary.limit)
  return (
    <Section title="Limite">
      <GlassCard className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-4">
          <Stat label="Disponível" cents={summary.available} />
          <Stat label="Usado" cents={summary.used} />
        </div>
        <div className="flex flex-col gap-2">
          <ProgressBar
            value={percent / 100}
            tone={summary.excess > 0 ? 'out' : limitTone(percent)}
            label="Uso do limite"
          />
          <p className="fc-text-sub text-fc-text-2 flex flex-wrap items-center gap-x-1">
            <span>
              <Sensitive>{percent}%</Sensitive> de
            </span>
            <AmountText cents={summary.limit} tone="neutral" className="fc-text-sub" />
          </p>
        </div>
        {summary.excess > 0 ? (
          <Banner tone="out" title="Acima do limite">
            <AmountText cents={summary.excess} tone="neutral" className="fc-text-label" /> além do
            limite.
          </Banner>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="fc-text-sub text-fc-text-2">
            Fecha dia {days.closingDay} · vence dia {days.dueDay}
          </p>
          <Link
            href={ACCOUNTS_HREF}
            className={cn(
              'fc-text-label text-fc-iris-hi min-h-fc-touch inline-flex items-center',
              FOCUS,
            )}
          >
            Editar em Mais &gt; Contas
          </Link>
        </div>
      </GlassCard>
    </Section>
  )
}

function Upcoming({ overview, selectedKey }: { overview: CardOverview; selectedKey: string }) {
  if (overview.upcoming.length === 0) return null
  return (
    <Section title="Próximas faturas">
      <GlassCard padding="none" className="px-4 py-1">
        {overview.upcoming.map((statement) => (
          <LinkRow
            key={statement.id}
            href={cardHref(overview.summary.accountId, statement.statementKey)}
            current={statement.statementKey === selectedKey}
            title={statementTitle(statement.dueDate, overview.today)}
            subtitle={`fecha ${dayMonth(statement.closingDate)} · vence\u00a0${fullDay(statement.dueDate)}`}
            trailing={
              <span className="flex flex-col items-end">
                <StatementAmount statement={statement} />
                {statement.predicted > 0 ? (
                  <span className="fc-text-caption text-fc-text-3 inline-flex gap-1">
                    previsto
                    <AmountText
                      cents={statement.predicted}
                      tone="neutral"
                      className="fc-text-caption"
                    />
                  </span>
                ) : null}
                {statement.installmentsAmount > 0 ? (
                  <span className="fc-text-caption text-fc-debt inline-flex gap-1">
                    parcelas
                    <AmountText
                      cents={statement.installmentsAmount}
                      tone="debt"
                      className="fc-text-caption"
                    />
                  </span>
                ) : null}
              </span>
            }
          />
        ))}
      </GlassCard>
    </Section>
  )
}

function Installments({ overview }: { overview: CardOverview }) {
  const { installmentsByMonth, activePurchases } = overview
  if (installmentsByMonth.length === 0 && activePurchases.length === 0) return null
  return (
    <>
      {installmentsByMonth.length > 0 ? (
        <Section title="Parcelas por mês" hint="Parcelas das faturas depois da atual">
          <GlassCard padding="none" className="px-4 py-1">
            {installmentsByMonth.map((month) => (
              <ListRow
                key={month.statementKey}
                title={monthYear(month.statementKey)}
                subtitle={`${month.count} ${month.count === 1 ? 'parcela' : 'parcelas'}`}
                trailing={<AmountText cents={month.amount} tone="debt" className="fc-text-label" />}
              />
            ))}
          </GlassCard>
        </Section>
      ) : null}
      {activePurchases.length > 0 ? (
        <Section title="Compras parceladas">
          <GlassCard padding="none" className="px-4 py-1">
            {activePurchases.map((purchase) => (
              <ActionRow
                key={purchase.purchaseId}
                wrap
                target={{ type: 'purchase', id: purchase.purchaseId }}
                title={purchase.description}
                subtitle={`${purchase.nextNumber}/${purchase.installmentCount} · termina ${monthYear(purchase.lastStatementKey)}`}
                trailing={
                  <span className="flex flex-col items-end">
                    <AmountText
                      cents={purchase.nextAmount}
                      tone="neutral"
                      className="fc-text-label"
                    />
                    <span className="fc-text-caption text-fc-text-3 inline-flex gap-1">
                      resta
                      <AmountText
                        cents={purchase.remainingAmount}
                        tone="neutral"
                        className="fc-text-caption"
                      />
                    </span>
                  </span>
                }
              />
            ))}
          </GlassCard>
        </Section>
      ) : null}
    </>
  )
}

/** Situação de estorno das compras, por id do lançamento. */
export type EntryRefunds = Readonly<Record<string, ExpenseRefundSummary>>

function Entries({
  overview,
  actions,
  refunds,
}: {
  overview: CardOverview
  actions?: ActionsData
  refunds?: EntryRefunds
}) {
  const { statement, items, totals } = overview.selected
  const isCurrent = statement.statementKey === overview.current.statementKey
  const badge = statementBadge(statement)
  return (
    <div id="compras" className="flex min-w-0 flex-col gap-3">
      <Section
        title={`Compras da ${statementTitle(statement.dueDate, overview.today).toLowerCase()}`}
        hint={`${badge.label} · vence ${fullDay(statement.dueDate)}`}
        href={isCurrent ? undefined : cardHref(overview.summary.accountId)}
        hrefLabel="Fatura atual"
      >
        {items.length === 0 ? (
          <EmptyState title="Nenhum lançamento nesta fatura" />
        ) : (
          <GlassCard padding="none" className="px-4 py-1">
            {items.map(({ txn, installment }) => {
              const entry = entryView(txn, installment)
              const returned = refunds?.[txn.id]
              return (
                <ActionRow
                  key={entry.id}
                  wrap
                  target={actions?.entries[txn.id] ? { type: 'entry', id: txn.id } : null}
                  title={entry.title}
                  subtitle={entry.subtitle}
                  tag={
                    returned ? (
                      <RefundTag label={REFUND_SITUATION_LABEL[returned.situation]} />
                    ) : null
                  }
                  detail={
                    returned?.situation === 'estornado-em-parte' ? (
                      <ReturnedDetail summary={returned} />
                    ) : null
                  }
                  trailing={
                    <>
                      {returned ? (
                        <span className="sr-only">
                          {returned.situation === 'estornado'
                            ? 'Valor estornado: '
                            : 'Valor do gasto: '}
                        </span>
                      ) : null}
                      <AmountText
                        cents={entry.cents}
                        tone={entry.tone}
                        showSign={entry.showSign}
                        className={
                          returned?.situation === 'estornado'
                            ? 'fc-text-label line-through'
                            : 'fc-text-label'
                        }
                      />
                    </>
                  }
                />
              )
            })}
            <div className="border-fc-divider flex min-h-14 items-center justify-between gap-3 border-t">
              <span className="fc-text-label text-fc-text">
                {totals.net < 0 ? 'Crédito a favor' : 'Total da fatura'}
              </span>
              <AmountText
                cents={totals.net}
                tone={totals.net < 0 ? 'in' : 'neutral'}
                className="fc-text-label"
              />
            </div>
            <Predicted cents={statement.predicted} />
          </GlassCard>
        )}
      </Section>
      {statement.id && statement.open > 0 && !isCurrent ? (
        <ActionButton target={{ type: 'pay', statementKey: statement.statementKey }}>
          Pagar esta fatura
        </ActionButton>
      ) : null}
    </div>
  )
}

function Past({ overview }: { overview: CardOverview }) {
  if (overview.past.length === 0) return null
  const selectedKey = overview.selected.statement.statementKey
  // Fatura em aberto selecionada abre o resumo do topo, não este histórico.
  const holdsSelected = (statements: CardOverview['past']) =>
    statements.some((s) => s.statementKey === selectedKey)
  const open = holdsSelected(overview.past) && !holdsSelected(overview.openPrevious.statements)
  return (
    <details className="group" open={open}>
      <summary
        className={cn(
          'fc-text-label text-fc-iris-hi min-h-fc-touch flex cursor-pointer items-center',
          FOCUS,
        )}
      >
        Faturas anteriores ({overview.past.length})
      </summary>
      <GlassCard padding="none" className="px-4 py-1">
        {overview.past.map((statement) => (
          <LinkRow
            key={statement.id}
            href={cardHref(overview.summary.accountId, statement.statementKey)}
            current={
              statement.statementKey === selectedKey &&
              !holdsSelected(overview.openPrevious.statements)
            }
            title={statementTitle(statement.dueDate, overview.today)}
            subtitle={statementBadge(statement).label}
            trailing={<StatementAmount statement={statement} />}
          />
        ))}
      </GlassCard>
    </details>
  )
}

/**
 * Uma coluna no celular (fatura atual, anteriores em aberto, limite, próximas, parcelas, compras);
 * a partir de 1024px os blocos se distribuem em duas colunas equilibradas, na mesma ordem.
 */
export function CardOverviewView({
  overview,
  actions,
  refunds,
}: {
  overview: CardOverview
  actions?: ActionsData
  refunds?: EntryRefunds
}) {
  const content = (
    <div className="grid gap-6 lg:block lg:columns-2 lg:[&>*]:mb-6 lg:[&>*]:break-inside-avoid">
      <StatementHero overview={overview} />
      <OpenPrevious overview={overview} />
      <LimitCard overview={overview} />
      <Upcoming overview={overview} selectedKey={overview.selected.statement.statementKey} />
      <Installments overview={overview} />
      <Entries overview={overview} actions={actions} refunds={refunds} />
      <Past overview={overview} />
    </div>
  )
  return actions ? <CardActions data={actions}>{content}</CardActions> : content
}
