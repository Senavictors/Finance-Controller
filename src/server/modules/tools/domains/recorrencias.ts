/**
 * Análises de recorrência no conector (FC2-EX-24): sugestões, resumo e dispensa. Invólucros finos:
 * todo número vem dos casos de uso de `recurring` (a tela usa o mesmo cálculo); aqui só se
 * convertem centavos em reais e se traduzem os nomes dos campos. Nada muda lançamento, série,
 * dívida ou fatura: a única escrita é a lista de sugestões dispensadas.
 */
import { z } from 'zod'

import {
  dismissSuggestion,
  isRecurringError,
  listDismissedSuggestions,
  recurrenceHealth,
  recurrenceOverview,
  suggestRecurrences,
  undoDismissal,
  type OverviewGroup,
  type RecurrenceInsightDeps,
  type SeriesHealthView,
  type SuggestionView,
} from '@/server/modules/recurring'

import { ToolError, defineTool, reais } from '../kit'
import type { DomainTool } from '../kit'

export type RecorrenciasDeps = RecurrenceInsightDeps

const chave = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .describe('chave da sugestão, como veio de sugerir_recorrencias.')

const suggestionOut = (s: SuggestionView) => ({
  chave: s.chave,
  nome: s.nome,
  conta: s.conta,
  estabelecimentoId: s.estabelecimentoId,
  categoria: s.categoria,
  valorTipico: reais(s.valorTipicoCents),
  diaTipico: s.diaTipico,
  periodicidade: s.periodicidade,
  mesAnual: s.mesAnual,
  ocorrencias: s.ocorrencias.map((o) => ({ id: o.id, data: o.data, valor: reais(o.valorCents) })),
  vinculos: s.vinculos,
})

const healthOut = (h: SeriesHealthView) => ({
  serieId: h.serieId,
  nome: h.nome,
  tipo: h.tipo,
  conta: h.conta,
  periodicidade: h.periodicidade,
  situacao: h.situacao,
  valorCadastrado: reais(h.valorCadastradoCents),
  dataPrevista: h.dataPrevista,
  ultimaOcorrencia: h.ultimaOcorrencia && {
    transacaoId: h.ultimaOcorrencia.transacaoId,
    data: h.ultimaOcorrencia.data,
    valor: reais(h.ultimaOcorrencia.valorCents),
  },
  mudanca: h.mudanca && {
    valorAntigo: reais(h.mudanca.antigoCents),
    valorNovo: reais(h.mudanca.novoCents),
  },
  dadosAte: h.dadosAte,
})

const totalsOut = (t: { totalCents: number; pagoCents: number; faltaCents: number }) => ({
  total: reais(t.totalCents),
  pago: reais(t.pagoCents),
  falta: reais(t.faltaCents),
})

const itemOut =
  (health: ReadonlyMap<string, SeriesHealthView>) => (item: OverviewGroup['itens'][number]) => {
    const { valorCents, ...rest } = item
    const saude = item.serieId ? health.get(item.serieId)?.situacao : undefined
    return { ...rest, valor: reais(valorCents), ...(saude ? { saude } : {}) }
  }

export const RECORRENCIAS_TOOLS: readonly DomainTool<RecorrenciasDeps>[] = [
  defineTool({
    name: 'sugerir_recorrencias',
    title: 'Sugerir recorrências',
    description:
      'Cobranças que se repetem (mensais e anuais) e ainda não têm cadastro, detectadas no histórico. Traz sugestoes, jaCadastradas (com casouCom: o que já cobre) e dispensadas (sugestao null: o padrão não aparece mais). Nada é gravado. Valores em reais. Para cadastrar, mostre ao dono e só com a aprovação dele use criar_recorrencia (amountCents em centavos = valorTipico x 100; mensal: dayOfMonth = diaTipico; anual: rrule FREQ=YEARLY com mesAnual e diaTipico).',
    write: false,
    schema: z.object({}),
    run: async (deps: RecorrenciasDeps, ctx) => {
      const found = await suggestRecurrences(ctx.userId, deps)
      const dismissed = await listDismissedSuggestions(ctx.userId, deps, { today: found.hoje })
      return {
        hoje: found.hoje,
        sugestoes: found.sugestoes.map(suggestionOut),
        jaCadastradas: found.jaCadastradas.map((s) => ({
          ...suggestionOut(s),
          casouCom: s.casouCom,
        })),
        dispensadas: dismissed.map((d) => ({
          chave: d.chave,
          dispensadaEm: d.dismissedAt,
          sugestao: d.sugestao && suggestionOut(d.sugestao),
        })),
      }
    },
  }),
  defineTool({
    name: 'resumo_das_recorrencias',
    title: 'Resumo das recorrências',
    description:
      'O mesmo resumo da tela de recorrências: no ciclo atual, fixas, parcelasDeCartao, emprestimos e repasses (repasses ficam fora de totalDeGastos), o que falta pagar, atrasados anteriores, pesoPorMes dos próximos 12 meses, términos de parcelas e empréstimos, quantidade de sugestões e saudeDasRecorrencias (em-dia, parou, sem-dados ou mudou-de-valor, com valor antigo e novo). Cada item com serieId repete a situação em saude. Valores em reais; não refaça as somas. Somente leitura.',
    write: false,
    schema: z.object({}),
    run: async (deps: RecorrenciasDeps, ctx) => {
      const overview = await recurrenceOverview(ctx.userId, deps)
      const { recorrencias } = await recurrenceHealth(ctx.userId, deps, { today: overview.hoje })
      const bySeries = new Map(recorrencias.map((h) => [h.serieId, h]))
      const group = (g: OverviewGroup) => ({
        ...totalsOut(g),
        itens: g.itens.map(itemOut(bySeries)),
      })
      return {
        hoje: overview.hoje,
        ciclo: overview.ciclo,
        fixas: group(overview.fixas),
        parcelasDeCartao: group(overview.parcelasDeCartao),
        emprestimos: group(overview.emprestimos),
        repasses: group(overview.repasses),
        totalDeGastos: totalsOut(overview.totalDeGastos),
        oQueFaltaPagar: reais(overview.oQueFaltaPagarCents),
        atrasadosAnteriores: {
          total: reais(overview.atrasadosAnteriores.totalCents),
          itens: overview.atrasadosAnteriores.itens.map(itemOut(bySeries)),
        },
        pesoPorMes: overview.pesoPorMes.map((m) => ({
          mes: m.mes,
          fixas: reais(m.fixasCents),
          parcelas: reais(m.parcelasCents),
          emprestimos: reais(m.emprestimosCents),
          total: reais(m.totalCents),
        })),
        terminos: overview.terminos.map(({ liberaPorMesCents, ...rest }) => ({
          ...rest,
          liberaPorMes: reais(liberaPorMesCents),
        })),
        quantidadeDeSugestoes: overview.sugestoesCount,
        saudeDasRecorrencias: recorrencias.map(healthOut),
      }
    },
  }),
  defineTool({
    name: 'dispensar_sugestao_de_recorrencia',
    title: 'Dispensar sugestão de recorrência',
    description:
      'Faz uma sugestão de sugerir_recorrencias não voltar, na tela e aqui. Só quando o dono pedir. Não muda lançamento nem recorrência; desfazer_dispensa_de_recorrencia traz de volta.',
    write: true,
    schema: z.object({ chave }),
    run: async (deps: RecorrenciasDeps, ctx, args) => {
      try {
        const result = await dismissSuggestion(ctx.userId, args, deps)
        return { chave: result.chave, dispensadaEm: result.dismissedAt }
      } catch (error) {
        if (isRecurringError(error) && error.code === 'RECURRING_SUGGESTION_NOT_FOUND') {
          throw new ToolError(
            'Sugestão não encontrada. Use a chave devolvida por sugerir_recorrencias.',
          )
        }
        throw error
      }
    },
  }),
  defineTool({
    name: 'desfazer_dispensa_de_recorrencia',
    title: 'Desfazer dispensa de recorrência',
    description:
      'Desfaz a dispensa de uma sugestão (chave em dispensadas de sugerir_recorrencias), que volta a ser sugerida. Não muda lançamento nem recorrência.',
    write: true,
    schema: z.object({ chave }),
    run: async (deps: RecorrenciasDeps, ctx, args) => {
      const { removed } = await undoDismissal(ctx.userId, args, deps)
      if (!removed) {
        throw new ToolError(
          'Dispensa não encontrada. Use uma chave de dispensadas em sugerir_recorrencias.',
        )
      }
      return { ok: true, chave: args.chave }
    },
  }),
]
