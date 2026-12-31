/**
 * Transporte no conector (FC2-EX-37; ADR-034). Invólucros finos: todo número e toda regra vêm do
 * módulo `transport` (a tela usa os mesmos casos de uso); aqui só se convertem centavos em reais e
 * se traduzem nomes. A escrita muda apenas tags: não passa pela trava de período conferido e não
 * precisa de `clientRequestId`, porque repetir a mesma marcação não regrava.
 */
import { z } from 'zod'

import { isLedgerError } from '@/server/modules/ledger'
import {
  MAX_MARK_ITEMS,
  getTransportOverview,
  isTransportError,
  markTransportPurpose,
  type Purpose,
  type TransportDeps,
} from '@/server/modules/transport'

import { ToolError, defineTool, reais } from '../kit'
import type { DomainTool } from '../kit'

export type TransporteDeps = TransportDeps & {
  /** Dia de São Paulo, `AAAA-MM-DD`. */
  today(): string
}

const PURPOSE_NAME = { WORK: 'trabalho', PERSONAL: 'pessoal' } as const
const PURPOSE_OF_NAME = { trabalho: 'WORK', pessoal: 'PERSONAL' } as const

const purposeName = (purpose: Purpose | null) => (purpose ? PURPOSE_NAME[purpose] : null)
const optionalReais = (cents: number | null) => (cents === null ? null : reais(cents))

async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (isTransportError(error)) {
      const id = typeof error.details.id === 'string' ? ` (id ${error.details.id})` : ''
      throw new ToolError(`${error.message}${id}`)
    }
    if (isLedgerError(error)) throw new ToolError(error.message)
    throw error
  }
}

export const TRANSPORTE_TOOLS: readonly DomainTool<TransporteDeps>[] = [
  defineTool({
    name: 'consultar_transporte',
    title: 'Transporte no ciclo',
    description:
      'O mesmo cartão de transporte da tela Hoje, no ciclo atual: teto, gasto, gasto de hoje, quanto resta, divisão entre trabalho, pessoal e a marcar, dias presenciais, quanto dá para gastar por dia presencial, média por dia de trabalho (mediaParcial: há gasto a marcar antes de hoje), quantos dias cabem e os gastos com finalidade e sugestão. sugestao é só palpite pelo dia presencial, não é marcação. null é dado que não existe (sem teto ou sem regra de renda), nunca zero. Valores em reais; não refaça as contas. Somente leitura.',
    write: false,
    schema: z.object({}),
    run: async (deps: TransporteDeps, ctx) => {
      const overview = await getTransportOverview(ctx.userId, { today: deps.today() }, deps)
      const { cycle, days, byPurpose } = overview
      return {
        hoje: overview.today,
        ciclo: {
          inicio: cycle.start,
          fim: cycle.end,
          diaDoCiclo: cycle.dayIndex,
          diasNoCiclo: cycle.daysInCycle,
        },
        teto: optionalReais(overview.limitCents),
        situacao: overview.status,
        gasto: reais(overview.spentCents),
        gastoHoje: reais(overview.spentTodayCents),
        resta: optionalReais(overview.remainingCents),
        porFinalidade: {
          trabalho: reais(byPurpose.workCents),
          pessoal: reais(byPurpose.personalCents),
          aMarcar: reais(byPurpose.unmarkedCents),
        },
        diasPresenciais: days && {
          total: days.total,
          antesDeHoje: days.elapsed,
          faltam: days.remaining,
          hojeEPresencial: days.isTodayPresential,
        },
        porDiaPresencial: optionalReais(overview.allowancePerDayCents),
        mediaPorDiaDeTrabalho: optionalReais(overview.averageWorkPerDayCents),
        diasQueCabem: overview.daysThatFit,
        mediaParcial: overview.isPartial,
        quantidadeAMarcar: overview.pendingCount,
        gastos: overview.items.map((item) => ({
          id: item.id,
          data: item.date,
          descricao: item.description,
          valor: reais(item.netCents),
          finalidade: purposeName(item.purpose),
          sugestao: purposeName(item.suggested),
        })),
      }
    },
  }),
  defineTool({
    name: 'marcar_finalidade_de_transporte',
    title: 'Marcar finalidade do transporte',
    description: `Marca gastos de transporte como trabalho ou pessoal (finalidade null limpa), de 1 a ${MAX_MARK_ITEMS} ids de consultar_transporte, tudo ou nada. Use só quando o dono disser a finalidade, nunca pela sugestao sozinha. Muda apenas as tags: valor, saldo, fatura, categoria e situação ficam iguais. A resposta traz só os alterados, com finalidadeAnterior (serve para desfazer); repetir a mesma marcação não altera nada.`,
    write: true,
    schema: z.object({
      ids: z
        .array(z.string().min(1).max(64))
        .min(1)
        .max(MAX_MARK_ITEMS)
        .describe('ids dos gastos, como vieram de consultar_transporte.'),
      finalidade: z
        .enum(['trabalho', 'pessoal'])
        .nullable()
        .describe('Finalidade dita pelo dono; null limpa a marca.'),
    }),
    run: async (deps: TransporteDeps, ctx, args) => {
      const purpose = args.finalidade === null ? null : PURPOSE_OF_NAME[args.finalidade]
      const { changed } = await guard(() =>
        markTransportPurpose(ctx.userId, { items: args.ids.map((id) => ({ id, purpose })) }, deps),
      )
      return {
        finalidade: args.finalidade,
        alterados: changed.map(({ id, previous }) => ({
          id,
          finalidadeAnterior: purposeName(previous),
        })),
      }
    },
  }),
]
