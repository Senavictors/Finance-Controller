/**
 * Trava por período conferido nas tools (FC2-EX-19): acrescenta `permitirPeriodoConferido` às
 * escritas, traduz a recusa e devolve o bloco `periodoConferido`. A regra mora no ledger.
 */
import { z } from 'zod'

import { runWithPeriodGate, type PeriodImpact } from '@/server/modules/ledger'

import { reais, ToolError } from './kit'
import type { ToolDefinition } from './registry'

/** Escritas que criam, movem, alteram ou excluem lançamento efetivado. */
export const PERIOD_PARAM_TOOLS: ReadonlySet<string> = new Set([
  'criar_lancamento',
  'atualizar_lancamento',
  'excluir_lancamento',
  'mover_lancamento_de_conta',
  'criar_transferencia',
  'excluir_transferencia',
  'criar_compra_no_cartao',
  'excluir_compra_no_cartao',
  'pagar_fatura',
  'mover_lancamento_de_fatura',
  'estornar_compra_no_cartao',
  'antecipar_parcelas',
  'aplicar_sugestao_de_transferencia',
  'aplicar_sugestao_de_pagamento_de_fatura',
  'casar_lancamento_com_previsto',
  'pagar_parcela_de_emprestimo',
  'confirmar_renda',
  'confirmar_previsto',
  'aportar_na_meta',
  'converter_desejo_em_compra',
  'lancar_por_texto',
  'importar_lancamentos',
  'importar_arquivo',
])

/** Desfazer e rotinas: nunca recusados, mas informam o que mudou. */
export const PERIOD_NOTICE_TOOLS: ReadonlySet<string> = new Set([
  'desfazer_importacao',
  'desfazer_lancamento_por_texto',
  'executar_rotina_de_recorrencias',
  'criar_recorrencia',
  'atualizar_recorrencia',
])

export const PERIOD_RETRY_HINT =
  'Confirme com o dono e reenvie com permitirPeriodoConferido=true; depois refaça a conferência com conferir_saldo.'

const PARAM_DESCRIPTION =
  'Padrão false. true libera gravar em período já conferido; só com o dono confirmando. Refaça a conferência depois.'

const DESCRIPTION_SUFFIX =
  'Período conferido: mudar o saldo de uma conta até a data da última conferência dela é recusado; com permitirPeriodoConferido=true grava e a resposta traz periodoConferido.'

export function periodBlock(impacts: readonly PeriodImpact[]) {
  return {
    aviso: 'O saldo já conferido mudou. Refaça a conferência com conferir_saldo.',
    contas: impacts.map((impact) => ({
      conta: impact.accountName,
      conferidaAte: impact.reconciledUntil,
      diferencaNoSaldo: reais(impact.differenceCents),
    })),
  }
}

export function withPeriodLock(tool: ToolDefinition): ToolDefinition {
  const takesParam = PERIOD_PARAM_TOOLS.has(tool.name)
  if (!takesParam && !PERIOD_NOTICE_TOOLS.has(tool.name)) return tool

  return {
    ...tool,
    ...(takesParam
      ? {
          description: `${tool.description} ${DESCRIPTION_SUFFIX}`,
          schema: (tool.schema as z.ZodObject).safeExtend({
            permitirPeriodoConferido: z.boolean().optional().describe(PARAM_DESCRIPTION),
          }),
        }
      : {}),
    async run(deps, ctx, args) {
      let allow = false
      let input = args
      if (takesParam && typeof args === 'object' && args !== null) {
        const { permitirPeriodoConferido, ...rest } = args as Record<string, unknown>
        allow = z.boolean().optional().parse(permitirPeriodoConferido) === true
        input = rest
      }
      const { result, impacts } = await runWithPeriodGate(
        {
          allowReconciledPeriod: allow,
          onError: (error, blocked) =>
            blocked ? new ToolError(`${blocked.message} ${PERIOD_RETRY_HINT}`) : error,
        },
        () => tool.run(deps, ctx, input),
      )
      return impacts.length > 0 && typeof result === 'object' && result !== null
        ? { ...result, periodoConferido: periodBlock(impacts) }
        : result
    },
  }
}
