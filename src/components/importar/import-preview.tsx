import { AmountText, Banner, Button, GlassCard } from '@/components/fc'

import type { ImportAccountOption, ImportResult } from './api-types'
import { ImportDuplicates } from './import-duplicates'
import { ImportReconciled } from './import-reconciled'
import { ImportSettlements } from './import-settlements'
import {
  PDF_EXPERIMENTAL_MESSAGE,
  PDF_EXPERIMENTAL_TITLE,
  STRONG_WARNING_TITLE,
  formatDay,
  groupWarnings,
  isPdfKind,
  kindLabel,
  plural,
} from './import-messages'
import { importableCount } from './use-import-flow'

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="fc-text-sub text-fc-text-2">{label}</dt>
      <dd className="fc-text-h2 text-fc-text tabular-nums">{value}</dd>
    </div>
  )
}

export function ImportPreview({
  preview,
  forced,
  onToggleForced,
  transferOptions = [],
  transferAccounts = {},
  onChooseTransferAccount,
  transferActions = {},
  onChooseTransferAction,
  allowReconciled = false,
  onToggleReconciled,
  committing,
  errorMessage,
  onCommit,
  onEditMapping,
  onClear,
}: {
  preview: ImportResult
  /** Duplicados marcados para gravar mesmo assim. */
  forced: string[]
  onToggleForced: (externalId: string) => void
  transferOptions?: ImportAccountOption[]
  transferAccounts?: Record<string, string>
  onChooseTransferAccount?: (externalId: string, accountId: string) => void
  transferActions?: Record<string, string>
  onChooseTransferAction?: (externalId: string, action: string) => void
  allowReconciled?: boolean
  onToggleReconciled?: () => void
  committing: boolean
  /** Falha ao gravar: a prévia continua na tela para tentar de novo. */
  errorMessage: string | null
  onCommit: () => void
  onEditMapping: (() => void) | null
  onClear: () => void
}) {
  const { counts, period, statement } = preview
  const warnings = groupWarnings(preview.warnings)
  const strong = warnings.filter((warning) => warning.strong)
  const notes = warnings.filter((warning) => !warning.strong)
  const toImport = importableCount(
    preview,
    forced,
    allowReconciled,
    Object.keys(transferAccounts).length,
  )

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <GlassCard className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <p className="fc-text-label text-fc-text">{kindLabel(preview.kind)}</p>
          {period ? (
            <p className="fc-text-sub text-fc-text-2">
              {formatDay(period.from)} a {formatDay(period.to)}
            </p>
          ) : null}
        </div>
        <dl className="grid grid-cols-3 gap-3">
          <Count label="Novos" value={counts.new} />
          <Count label="Já existentes" value={counts.duplicate} />
          <Count label="Sem categoria" value={counts.uncategorized} />
          <Count label="Ignorados" value={counts.ignored} />
          <Count label="Com erro" value={counts.error} />
        </dl>
        {statement ? (
          <dl className="border-fc-divider flex flex-wrap items-end justify-between gap-3 border-t pt-3">
            <div className="flex flex-col gap-1">
              <dt className="fc-text-sub text-fc-text-2">Vencimento</dt>
              <dd className="fc-text-body text-fc-text">
                {statement.dueDate ? formatDay(statement.dueDate) : 'Não informado'}
              </dd>
            </div>
            <div className="flex flex-col items-end gap-1">
              <dt className="fc-text-sub text-fc-text-2">Total da fatura</dt>
              <dd>
                {statement.totalCents === null ? (
                  <span className="fc-text-body text-fc-text">Não informado</span>
                ) : (
                  <AmountText cents={statement.totalCents} tone="neutral" />
                )}
              </dd>
            </div>
          </dl>
        ) : null}
      </GlassCard>

      <ImportSettlements
        preview={preview}
        accounts={transferOptions}
        chosen={transferAccounts}
        disabled={committing}
        onChoose={(externalId, accountId) => onChooseTransferAccount?.(externalId, accountId)}
        actions={transferActions}
        onAction={(externalId, action) => onChooseTransferAction?.(externalId, action)}
      />

      <ImportReconciled
        entries={preview.reconciledPeriodEntries ?? []}
        total={preview.reconciledPeriodTotal}
        allowed={allowReconciled}
        disabled={committing}
        onToggle={() => onToggleReconciled?.()}
      />

      <ImportDuplicates
        duplicates={preview.duplicateEntries}
        possible={preview.possibleDuplicates}
        possibleTotal={preview.possibleDuplicatesTotal}
        forced={forced}
        disabled={committing}
        onToggle={onToggleForced}
      />

      {isPdfKind(preview.kind) ? (
        <Banner tone="info" title={PDF_EXPERIMENTAL_TITLE}>
          {PDF_EXPERIMENTAL_MESSAGE}
        </Banner>
      ) : null}
      {strong.length > 0 ? (
        <Banner tone="pend" title={STRONG_WARNING_TITLE}>
          <ul>
            {strong.map((warning) => (
              <li key={warning.code}>{warning.message}</li>
            ))}
          </ul>
        </Banner>
      ) : null}
      {notes.length > 0 ? (
        <Banner tone="info" title="Avisos">
          <ul>
            {notes.map((warning) => (
              <li key={warning.code}>{warning.message}</li>
            ))}
          </ul>
        </Banner>
      ) : null}
      {errorMessage ? <Banner tone="pend" title={errorMessage} /> : null}

      <div className="flex flex-col gap-2">
        {toImport === 0 ? (
          <p className="fc-text-body text-fc-text text-center">
            {counts.duplicate > 0
              ? 'Nada novo neste arquivo.'
              : 'Nenhum lançamento para importar neste arquivo.'}
          </p>
        ) : null}
        <Button size="lg" loading={committing} disabled={toImport === 0} onClick={onCommit}>
          {errorMessage
            ? 'Tentar de novo'
            : `Importar ${plural(toImport, 'lançamento', 'lançamentos')}`}
        </Button>
        {onEditMapping ? (
          <Button variant="glass" disabled={committing} onClick={onEditMapping}>
            Ajustar colunas
          </Button>
        ) : null}
        <Button variant="ghost" disabled={committing} onClick={onClear}>
          Escolher outro arquivo
        </Button>
      </div>
    </div>
  )
}
