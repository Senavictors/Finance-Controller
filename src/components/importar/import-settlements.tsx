import { AmountText, Field, GlassCard } from '@/components/fc'

import type { ImportAccountOption, ImportExistingSide, ImportResult } from './api-types'
import { INPUT_CLASS } from './form-classes'
import { formatDay, plural } from './import-messages'
import { SEPARATE } from './use-import-flow'

interface Line {
  key: string
  text: string
  date: string
  cents: number
  existing?: ImportExistingSide[]
}

function Section({ title, lines }: { title: string; lines: Line[] }) {
  if (lines.length === 0) return null
  return (
    <GlassCard padding="sm">
      <details>
        <summary className="fc-text-label text-fc-text min-h-fc-touch flex cursor-pointer items-center">
          {title}
        </summary>
        <ul>
          {lines.map((line) => (
            <li
              key={line.key}
              className="border-fc-divider flex min-w-0 items-start justify-between gap-3 border-t py-3"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <p className="fc-text-body text-fc-text break-words">{line.text}</p>
                <p className="fc-text-sub text-fc-text-2">{formatDay(line.date)}</p>
              </div>
              <AmountText cents={line.cents} tone="neutral" />
            </li>
          ))}
        </ul>
      </details>
    </GlassCard>
  )
}

/** Linhas que só entram como transferência, com a conta escolhida pelo dono. */
function leftOut(preview: ImportResult): Line[] {
  const lines = new Map<string, Line>()
  for (const item of preview.unpairedTransfers ?? []) {
    if (item.written) continue
    lines.set(item.externalId, {
      key: item.externalId,
      text: item.description,
      date: item.date,
      cents: item.amountCents,
      existing: item.existing,
    })
  }
  for (const item of preview.possibleTransfers ?? []) {
    if (item.written) continue
    const side = item.outgoing ? item.from : item.to
    lines.set(item.externalId, {
      key: item.externalId,
      text: side.description,
      date: side.date,
      cents: item.amountSigned,
      existing: item.existing,
    })
  }
  return [...lines.values()]
}

function Unresolved({
  lines,
  accounts,
  chosen,
  disabled,
  onChoose,
  actions,
  onAction,
}: {
  lines: Line[]
  accounts: ImportAccountOption[]
  chosen: Record<string, string>
  disabled: boolean
  onChoose: (externalId: string, accountId: string) => void
  actions: Record<string, string>
  onAction: (externalId: string, action: string) => void
}) {
  if (lines.length === 0) return null
  return (
    <GlassCard padding="sm" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <p className="fc-text-label text-fc-text">
          {plural(lines.length, 'transferência sem par', 'transferências sem par')}
        </p>
        <p className="fc-text-sub text-fc-text-2">
          Sem escolher a outra conta, a linha fica de fora e o saldo difere do banco.
        </p>
      </div>
      <ul>
        {lines.map((line) => (
          <li key={line.key} className="border-fc-divider flex flex-col gap-2 border-t py-3">
            <div className="flex min-w-0 items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                <p className="fc-text-body text-fc-text break-words">{line.text}</p>
                <p className="fc-text-sub text-fc-text-2">{formatDay(line.date)}</p>
              </div>
              <AmountText cents={line.cents} tone="neutral" />
            </div>
            <Field label={line.cents < 0 ? 'Foi para a conta' : 'Veio da conta'}>
              {(control) => (
                <select
                  {...control}
                  disabled={disabled}
                  value={chosen[line.key] ?? ''}
                  onChange={(event) => onChoose(line.key, event.currentTarget.value)}
                  className={INPUT_CLASS}
                >
                  <option value="">Deixar de fora</option>
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <ExistingChoice
              existing={(line.existing ?? []).filter(
                (side) => side.sameAccount || side.accountId === chosen[line.key],
              )}
              visible={Boolean(chosen[line.key])}
              value={actions[line.key] ?? ''}
              disabled={disabled}
              onChange={(action) => onAction(line.key, action)}
            />
          </li>
        ))}
      </ul>
    </GlassCard>
  )
}

/** A conta escolhida já tem o valor: converter o que existe ou confirmar dois movimentos. */
function ExistingChoice({
  existing,
  visible,
  value,
  disabled,
  onChange,
}: {
  existing: ImportExistingSide[]
  visible: boolean
  value: string
  disabled: boolean
  onChange: (action: string) => void
}) {
  if (!visible || existing.length === 0) return null
  return (
    <Field label="Já existe um lançamento de mesmo valor">
      {(control) => (
        <select
          {...control}
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          className={INPUT_CLASS}
        >
          <option value="">Deixar de fora</option>
          {existing.map((side) => (
            <option key={side.transactionId} value={side.transactionId}>
              {`Converter: ${side.description} (${formatDay(side.date)})`}
            </option>
          ))}
          <option value={SEPARATE}>São dois movimentos</option>
        </select>
      )}
    </Field>
  )
}

/** O que o arquivo tem além de gasto e renda: transferências e pagamentos de fatura. */
export function ImportSettlements({
  preview,
  accounts,
  chosen,
  disabled,
  onChoose,
  actions = {},
  onAction = () => {},
}: {
  preview: ImportResult
  /** Outras contas do dono que podem receber ou mandar a transferência. */
  accounts: ImportAccountOption[]
  chosen: Record<string, string>
  disabled: boolean
  onChoose: (externalId: string, accountId: string) => void
  actions?: Record<string, string>
  onAction?: (externalId: string, action: string) => void
}) {
  const transfers = (preview.recognizedTransfers ?? []).map((item) => ({
    key: item.externalId,
    text: `${item.from.accountName} para ${item.to.accountName}`,
    date: item.from.date,
    cents: item.amountCents,
  }))
  const paid = (preview.recognizedCardPayments ?? []).map((item) => ({
    key: item.externalId,
    text: item.card ? `${item.description} (${item.card})` : item.description,
    date: item.date,
    cents: item.amountCents,
  }))
  const pending = (preview.pendingCardPayments ?? []).map((item) => ({
    key: item.externalId,
    text: item.description,
    date: item.date,
    cents: item.amountCents,
  }))
  return (
    <>
      <Section
        title={plural(
          transfers.length,
          'transferência entre contas',
          'transferências entre contas',
        )}
        lines={transfers}
      />
      <Unresolved
        lines={leftOut(preview)}
        accounts={accounts}
        chosen={chosen}
        disabled={disabled}
        onChoose={onChoose}
        actions={actions}
        onAction={onAction}
      />
      <Section
        title={plural(paid.length, 'pagamento de fatura', 'pagamentos de fatura')}
        lines={paid}
      />
      <Section
        title={
          plural(pending.length, 'pagamento pendente', 'pagamentos pendentes') +
          ' (não entram; o saldo fica diferente do banco até pagar a fatura no cartão)'
        }
        lines={pending}
      />
    </>
  )
}
