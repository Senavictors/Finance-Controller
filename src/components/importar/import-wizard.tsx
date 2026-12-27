'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'

import { Banner, Button, Field, GlassCard, Skeleton } from '@/components/fc'
import { cn } from '@/lib/utils'

import { AccountStep, destinationLabel } from './account-step'
import { IMPORT_KINDS, type ImportAccountOption, type ImportKind } from './api-types'
import { CsvMapper } from './csv-mapper'
import { FileStep } from './file-step'
import { INPUT_CLASS } from './form-classes'
import { ImportDone, importedSummary } from './import-done'
import { KIND_LABELS, fileTypeLabel, formatFileSize, plural } from './import-messages'
import { ImportPreview } from './import-preview'
import { PasswordStep } from './password-step'
import { useImportFlow, type FlowState } from './use-import-flow'

const STEP_TOTAL = 4

function describeStep(state: FlowState, choosingAccount: boolean): { step: number; title: string } {
  if (choosingAccount) return { step: 1, title: 'Escolha a conta' }
  switch (state.status) {
    case 'idle':
      return { step: 2, title: 'Escolha o arquivo' }
    case 'fileSelected':
    case 'previewing':
      return { step: 2, title: 'Lendo arquivo' }
    case 'needsPassword':
      return { step: 2, title: 'PDF com senha' }
    case 'needsMapping':
      return { step: 2, title: 'Colunas da planilha' }
    case 'previewReady':
    case 'committing':
      return { step: 3, title: 'Prévia' }
    case 'done':
      return { step: 4, title: 'Concluído' }
    case 'error':
      return state.error?.stage === 'commit'
        ? { step: 3, title: 'Prévia' }
        : { step: 2, title: 'Não deu para ler o arquivo' }
  }
}

/** Texto da região `aria-live`: resultado e erro de cada etapa. */
function announce(state: FlowState): string {
  switch (state.status) {
    case 'previewing':
      return 'Lendo arquivo...'
    case 'needsPassword':
      return state.passwordError ?? 'Este PDF tem senha.'
    case 'needsMapping':
      return state.mappingError ?? 'Indique as colunas da planilha.'
    case 'previewReady':
      return state.preview
        ? `Prévia pronta: ${plural(state.preview.counts.new, 'novo', 'novos')}, ${plural(state.preview.counts.duplicate, 'já existente', 'já existentes')}.`
        : ''
    case 'committing':
      return 'Importando...'
    case 'done':
      return state.result ? importedSummary(state.result.counts.new) : ''
    case 'error':
      return state.error?.message ?? ''
    default:
      return ''
  }
}

export function ImportWizard({ accounts }: { accounts: ImportAccountOption[] }) {
  const router = useRouter()
  const onImported = useCallback(() => router.refresh(), [router])
  const flow = useImportFlow({ onImported })
  const { state } = flow
  const [changingAccount, setChangingAccount] = useState(false)

  const account = accounts.find((item) => item.id === state.accountId) ?? null
  const choosingAccount = changingAccount || account === null
  const { step, title } = describeStep(state, choosingAccount)

  // O foco vai para o título quando o passo muda (não na primeira montagem).
  const headingRef = useRef<HTMLHeadingElement>(null)
  const previousTitle = useRef(title)
  useEffect(() => {
    if (previousTitle.current === title) return
    previousTitle.current = title
    headingRef.current?.focus()
  }, [title])

  const fileSummary = state.file ? (
    <GlassCard padding="sm" className="flex min-w-0 flex-col gap-1">
      <p className="fc-text-body text-fc-text truncate">{state.file.name}</p>
      <p className="fc-text-sub text-fc-text-2">
        {fileTypeLabel(state.file.name)} · {formatFileSize(state.file.size)}
      </p>
    </GlassCard>
  ) : null

  const otherFile = (
    <Button variant="ghost" onClick={flow.clearFile}>
      Escolher outro arquivo
    </Button>
  )

  function renderBody() {
    if (choosingAccount) {
      return (
        <AccountStep
          accounts={accounts}
          onSelect={(id) => {
            setChangingAccount(false)
            flow.selectAccount(id)
          }}
        />
      )
    }

    const commitError = state.status === 'error' && state.error?.stage === 'commit'
    if (
      state.preview &&
      (state.status === 'previewReady' || state.status === 'committing' || commitError)
    ) {
      return (
        <ImportPreview
          preview={state.preview}
          forced={state.forced}
          onToggleForced={flow.toggleForced}
          transferOptions={accounts.filter(
            (item) => item.type !== 'CREDIT_CARD' && item.id !== state.accountId,
          )}
          transferAccounts={state.transferAccounts}
          onChooseTransferAccount={flow.setTransferAccount}
          transferActions={state.transferActions}
          onChooseTransferAction={flow.setTransferAction}
          allowReconciled={state.allowReconciled}
          onToggleReconciled={flow.toggleReconciled}
          committing={state.status === 'committing'}
          errorMessage={commitError ? (state.error?.message ?? null) : null}
          onCommit={commitError ? flow.retry : flow.commit}
          onEditMapping={
            state.status === 'previewReady' && state.mappingRequest ? flow.editMapping : null
          }
          onClear={flow.clearFile}
        />
      )
    }

    switch (state.status) {
      case 'idle':
        return <FileStep onSelect={flow.selectFile} />
      case 'fileSelected':
      case 'previewing':
        return (
          <>
            {fileSummary}
            <GlassCard className="flex flex-col gap-3">
              <p className="fc-text-body text-fc-text">Lendo arquivo...</p>
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </GlassCard>
            {otherFile}
          </>
        )
      case 'needsPassword':
        return (
          <>
            {fileSummary}
            <PasswordStep error={state.passwordError} onSubmit={flow.submitPassword} />
            {otherFile}
          </>
        )
      case 'needsMapping':
        return state.mappingRequest ? (
          <>
            {fileSummary}
            <CsvMapper
              request={state.mappingRequest}
              current={state.mapping}
              error={state.mappingError}
              onSubmit={flow.submitMapping}
            />
            {otherFile}
          </>
        ) : null
      case 'done':
        return state.result ? <ImportDone result={state.result} onReset={flow.reset} /> : null
      case 'error': {
        const code = state.error?.code
        const canPickKind =
          code === 'PDF_LAYOUT_UNRECOGNIZED' || code === 'FORMAT_NOT_RECOGNIZED' || state.kind
        return (
          <>
            {state.error ? <Banner tone="pend" title={state.error.message} /> : null}
            {state.file ? (
              <>
                {fileSummary}
                {canPickKind ? <KindPicker value={state.kind} onChange={flow.setKind} /> : null}
                <Button onClick={flow.retry}>Tentar de novo</Button>
                {otherFile}
              </>
            ) : (
              <FileStep onSelect={flow.selectFile} />
            )}
          </>
        )
      }
      default:
        return null
    }
  }

  return (
    <section aria-labelledby="import-step-title" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div aria-hidden="true" className="flex gap-1">
          {Array.from({ length: STEP_TOTAL }, (_, index) => (
            <span
              key={index}
              className={cn(
                'rounded-fc-pill h-1 flex-1',
                index < step ? 'bg-fc-iris' : 'bg-fc-glass-strong',
              )}
            />
          ))}
        </div>
        <p className="fc-text-caption text-fc-text-2 uppercase">
          Passo {step} de {STEP_TOTAL}
        </p>
        <h2
          id="import-step-title"
          ref={headingRef}
          tabIndex={-1}
          className="fc-text-h2 text-fc-text outline-none"
        >
          {title}
        </h2>
      </div>

      <p aria-live="polite" className="sr-only">
        {announce(state)}
      </p>

      {!choosingAccount && account && state.status !== 'done' ? (
        <div className="flex items-center gap-3">
          <p className="fc-text-sub text-fc-text-2 min-w-0 flex-1 truncate">
            {account.name} · {destinationLabel(account.type)}
          </p>
          <Button
            variant="ghost"
            disabled={state.status === 'committing'}
            onClick={() => setChangingAccount(true)}
          >
            Trocar conta
          </Button>
        </div>
      ) : null}

      {renderBody()}

      {changingAccount && account ? (
        <Button variant="ghost" onClick={() => setChangingAccount(false)}>
          Manter {account.name}
        </Button>
      ) : null}
    </section>
  )
}

function KindPicker({
  value,
  onChange,
}: {
  value: ImportKind | null
  onChange: (kind: ImportKind | null) => void
}) {
  return (
    <Field label="Tipo do arquivo">
      {(control) => (
        <select
          {...control}
          value={value ?? ''}
          onChange={(event) => onChange((event.currentTarget.value || null) as ImportKind | null)}
          className={INPUT_CLASS}
        >
          <option value="">Reconhecer automaticamente</option>
          {IMPORT_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {KIND_LABELS[kind]}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}
