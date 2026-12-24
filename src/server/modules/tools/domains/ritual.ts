/** Tool de leitura da sequência do ritual diário (FC2-F6-02, ADR-025). */
import { z } from 'zod'

import type { RitualView } from '@/server/modules/ritual/application/get-ritual'

import { defineTool, type DomainTool } from '../kit'

export interface RitualDeps {
  getRitual(userId: string): Promise<RitualView>
}

export const RITUAL_TOOLS: DomainTool<RitualDeps>[] = [
  defineTool<RitualDeps, z.ZodObject<Record<string, never>>>({
    name: 'consultar_ritual',
    title: 'Sequência do ritual',
    description:
      'Dias seguidos em dia (lançamento registrado e fila de revisão sem pendências), dias completos nos últimos 7 e itens a revisar.',
    write: false,
    schema: z.object({}),
    async run(deps, ctx) {
      const view = await deps.getRitual(ctx.userId)
      return {
        sequenciaDias: view.streak,
        folgasUsadas: view.graceUsed,
        hojeConcluido: view.todayState === 'DONE',
        diasCompletosNaSemana: view.weekDone,
        itensParaRevisar: view.pendingReview,
      }
    },
  }),
]
