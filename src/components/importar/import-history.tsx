'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { History } from 'lucide-react'

import { Banner, Button, Chip, EmptyState, GlassCard, ListRow } from '@/components/fc'
import { todayInBusinessZone } from '@/lib/period'
import { periodFetch } from '@/lib/period-fetch'

import type { ImportHistoryEntry } from './api-types'
import { formatDay, kindLabel, plural } from './import-messages'

const STATUS_LABELS: Partial<Record<ImportHistoryEntry['status'], string>> = {
  PENDING: 'Pendente',
  FAILED: 'Falhou',
  UNDONE: 'Desfeito',
}

interface UndoCounts {
  removed: unknown[]
  kept: unknown[]
}

interface UndoState {
  batchId: string
  busy: boolean
  /** Prévia recebida: falta o segundo passo. */
  preview: UndoCounts | null
  message: string | null
}

async function requestJson(url: string, method: string): Promise<unknown> {
  const response = await periodFetch(url, { method }).catch(() => null)
  if (!response) throw new Error('Sem conexão. Tente de novo.')
  const body = (await response.json().catch(() => null)) as { error?: string } | null
  if (!response.ok) throw new Error(body?.error ?? 'Não foi possível concluir. Tente de novo.')
  return body
}

const messageOf = (error: unknown) => (error as Error).message

/** Histórico dos lotes, com "Desfazer" em dois passos (prévia e confirmação). */
export function ImportHistory({ items }: { items: ImportHistoryEntry[] }) {
  const router = useRouter()
  const [undo, setUndo] = useState<UndoState | null>(null)

  async function run(batchId: string, dryRun: boolean) {
    setUndo({
      batchId,
      busy: true,
      preview: dryRun ? null : (undo?.preview ?? null),
      message: null,
    })
    try {
      const result = (await requestJson(
        `/api/imports/${encodeURIComponent(batchId)}/undo?dryRun=${dryRun}`,
        'POST',
      )) as UndoCounts
      if (dryRun) {
        setUndo({ batchId, busy: false, preview: result, message: null })
        return
      }
      setUndo({
        batchId,
        busy: false,
        preview: null,
        message:
          `${plural(result.removed.length, 'lançamento apagado', 'lançamentos apagados')}, ` +
          `${plural(result.kept.length, 'mantido', 'mantidos')}.`,
      })
      router.refresh()
    } catch (error) {
      setUndo({ batchId, busy: false, preview: null, message: messageOf(error) })
    }
  }

  return (
    <section aria-labelledby="import-history-title" className="flex flex-col gap-3">
      <h2 id="import-history-title" className="fc-text-caption text-fc-text-2 uppercase">
        Importações recentes
      </h2>
      {items.length === 0 ? (
        <EmptyState
          icon={<History />}
          title="Nada importado ainda"
          description="Os arquivos que você importar aparecem aqui."
        />
      ) : (
        <GlassCard padding="none" className="px-4 py-1">
          <ul>
            {items.map((item) => {
              const period =
                item.periodStart && item.periodEnd
                  ? `${formatDay(item.periodStart)} a ${formatDay(item.periodEnd)}`
                  : null
              const status = STATUS_LABELS[item.status]
              const current = undo?.batchId === item.id ? undo : null
              return (
                <li key={item.id} className="border-fc-divider border-b last:border-b-0">
                  <ListRow
                    divider={false}
                    title={kindLabel(item.kind, item.label)}
                    subtitle={
                      <>
                        <span className="block truncate">
                          {[item.accountName, period].filter(Boolean).join(' · ')}
                        </span>
                        <span className="block truncate">
                          {plural(item.newCount, 'novo', 'novos')} ·{' '}
                          {plural(item.duplicateCount, 'já existente', 'já existentes')} ·{' '}
                          {formatDay(todayInBusinessZone(new Date(item.createdAt)))}
                        </span>
                      </>
                    }
                    trailing={
                      status ? (
                        <Chip tone="pend">{status}</Chip>
                      ) : (
                        <Button
                          variant="ghost"
                          disabled={undo?.busy || Boolean(current?.preview)}
                          loading={current?.busy && !current.preview}
                          onClick={() => run(item.id, true)}
                        >
                          Desfazer
                        </Button>
                      )
                    }
                  />
                  <div aria-live="polite">
                    {current?.preview ? (
                      <div className="flex flex-col gap-2 pb-3">
                        <p className="fc-text-sub text-fc-text">
                          Apagar{' '}
                          {plural(current.preview.removed.length, 'lançamento', 'lançamentos')}?
                          {current.preview.kept.length > 0
                            ? ` ${plural(current.preview.kept.length, 'será mantido', 'serão mantidos')} (alterado, conciliado ou vinculado).`
                            : ''}
                        </p>
                        <div className="flex gap-2">
                          <Button
                            variant="danger"
                            loading={current.busy}
                            onClick={() => run(item.id, false)}
                          >
                            Confirmar
                          </Button>
                          <Button
                            variant="ghost"
                            disabled={current.busy}
                            onClick={() => setUndo(null)}
                          >
                            Cancelar
                          </Button>
                        </div>
                      </div>
                    ) : null}
                    {current?.message ? <Banner tone="info" title={current.message} /> : null}
                  </div>
                </li>
              )
            })}
          </ul>
        </GlassCard>
      )}
    </section>
  )
}

export function SavedMappings({ items }: { items: { accountId: string; accountName: string }[] }) {
  const router = useRouter()
  const [confirming, setConfirming] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function remove(accountId: string) {
    setError(null)
    try {
      await requestJson(`/api/imports/mappings/${encodeURIComponent(accountId)}`, 'DELETE')
      setConfirming(null)
      router.refresh()
    } catch (cause) {
      setError(messageOf(cause))
    }
  }

  if (items.length === 0) return null
  return (
    <section aria-labelledby="import-mappings-title" className="flex flex-col gap-3">
      <h2 id="import-mappings-title" className="fc-text-caption text-fc-text-2 uppercase">
        Colunas de CSV salvas
      </h2>
      {error ? <Banner tone="pend" title={error} /> : null}
      <GlassCard padding="none" className="px-4 py-1">
        <ul>
          {items.map((item) => (
            <li key={item.accountId} className="border-fc-divider border-b last:border-b-0">
              <ListRow
                divider={false}
                title={item.accountName}
                subtitle="A próxima planilha igual não pede as colunas."
                trailing={
                  <Button
                    variant={confirming === item.accountId ? 'danger' : 'ghost'}
                    onClick={() =>
                      confirming === item.accountId
                        ? remove(item.accountId)
                        : setConfirming(item.accountId)
                    }
                  >
                    {confirming === item.accountId ? 'Confirmar' : 'Remover'}
                  </Button>
                }
              />
            </li>
          ))}
        </ul>
      </GlassCard>
    </section>
  )
}
