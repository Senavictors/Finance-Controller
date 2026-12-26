import { runWithPeriodGate, type PeriodImpact } from '@/server/modules/ledger'
import { autoConfirmSeries } from './auto-confirm'
import { listOutstanding } from './list-outstanding'
import { materializeSeries } from './materialize-series'
import type { RecurringDeps } from './ports'
import { resolveToday } from './shared'

export interface DailyJobResult {
  /** Séries ativas processadas. */
  series: number
  /** Previstos criados. */
  created: number
  /** Previstos confirmados por `autoConfirm`. */
  confirmed: number
  /** Total de previstos atrasados após o job. */
  outstanding: number
  /** Séries que falharam (o job segue com as demais; a próxima execução repete). */
  failed: number
  /** Saldos já conferidos que a rotina mudou; ausente quando nenhum. */
  periodoConferido?: PeriodImpact[]
}

/**
 * Job diário (ADR-030): por usuário, materializa as séries ativas até hoje + 90 dias, aplica
 * `autoConfirm` e conta os atrasados. Idempotente. Logs só com contagens e nomes de erro.
 */
export async function runDailyJob(
  deps: RecurringDeps,
  opts: { today?: string; userId?: string } = {},
): Promise<DailyJobResult> {
  const { result, impacts } = await runWithPeriodGate({}, () => processSeries(deps, opts))
  return impacts.length > 0 ? { ...result, periodoConferido: impacts } : result
}

async function processSeries(
  deps: RecurringDeps,
  opts: { today?: string; userId?: string },
): Promise<DailyJobResult> {
  const today = resolveToday(deps, opts.today)
  const userIds = opts.userId ? [opts.userId] : await deps.repo.listUserIdsWithActiveSeries()
  const result: DailyJobResult = {
    series: 0,
    created: 0,
    confirmed: 0,
    outstanding: 0,
    failed: 0,
  }

  for (const userId of userIds) {
    for (const series of await deps.repo.listSeries(userId, { activeOnly: true })) {
      result.series += 1
      try {
        const synced = await materializeSeries(userId, series.id, deps, { today })
        result.created += synced.created
        result.confirmed += await autoConfirmSeries(series, deps, today)
      } catch (error) {
        result.failed += 1
        console.error(
          '[recurring] falha ao processar série:',
          error instanceof Error ? error.name : 'unknown',
        )
      }
    }
    result.outstanding += (await listOutstanding(userId, today, deps)).length
  }
  return result
}
