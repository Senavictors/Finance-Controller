/**
 * Tools de importações (FC2-F4-07, ADR-025/033): histórico, desfazer lote e mapeamentos de CSV.
 * Só traduz nomes e formatos: as regras moram nos use-cases de `imports`.
 */
import { z } from 'zod'

import { isImportError } from '@/server/modules/imports'
import type {
  ImportBatchSummary,
  SavedCsvMapping,
} from '@/server/modules/imports/application/ports'
import type { UndoImportResult, UndoItem } from '@/server/modules/imports/application/undo-batch'

import { ToolError, defineTool, norm, reais } from '../kit'
import type { DomainTool } from '../kit'

export interface ImportacaoDeps {
  listBatches(userId: string, limit: number): Promise<ImportBatchSummary[]>
  undoBatch(userId: string, input: { batchId: string; dryRun: boolean }): Promise<UndoImportResult>
  listCsvMappings(userId: string): Promise<SavedCsvMapping[]>
  removeCsvMapping(userId: string, accountId: string): Promise<boolean>
}

const item = ({ transactionId, date, amountCents, description }: UndoItem) => ({
  id: transactionId,
  data: date,
  valor: reais(amountCents),
  descricao: description,
})

export const IMPORTACAO_TOOLS: DomainTool<ImportacaoDeps>[] = [
  defineTool<ImportacaoDeps, z.ZodObject<{ limite: z.ZodOptional<z.ZodNumber> }>>({
    name: 'listar_importacoes',
    title: 'Listar importações',
    description:
      'Lotes importados, do mais recente ao mais antigo: origem, data, período, contagens e situação. O id serve para desfazer_importacao.',
    write: false,
    schema: z.object({ limite: z.number().int().min(1).max(50).optional() }),
    async run(deps, ctx, args) {
      const batches = await deps.listBatches(ctx.userId, args.limite ?? 10)
      return {
        importacoes: batches.map((batch) => ({
          id: batch.id,
          origem: batch.label,
          formato: batch.kind,
          conta: batch.accountName,
          importadoEm: batch.createdAt,
          periodo:
            batch.periodStart && batch.periodEnd
              ? { de: batch.periodStart, ate: batch.periodEnd }
              : null,
          linhas: batch.totalRows,
          novos: batch.newCount,
          jaExistentes: batch.duplicateCount,
          comErro: batch.errorCount,
          situacao: batch.status,
        })),
      }
    },
  }),

  defineTool<ImportacaoDeps, z.ZodObject<{ id: z.ZodString; dryRun: z.ZodDefault<z.ZodBoolean> }>>({
    name: 'desfazer_importacao',
    title: 'Desfazer importação',
    description:
      'Apaga os lançamentos de um lote que não foram alterados à mão, conciliados, convertidos em transferência ou usados para confirmar um previsto; os mantidos vêm com o motivo. Comece com dryRun=true (padrão), mostre a prévia ao dono e só depois chame com dryRun=false. Contas e categorias criadas pelo lote permanecem.',
    write: true,
    destructive: true,
    schema: z.object({
      id: z.string().min(1).describe('Id do lote, de listar_importacoes.'),
      dryRun: z.boolean().default(true).describe('true: só a prévia, nada é apagado.'),
    }),
    async run(deps, ctx, args) {
      try {
        const result = await deps.undoBatch(ctx.userId, {
          batchId: args.id,
          dryRun: args.dryRun,
        })
        return {
          previa: result.dryRun,
          jaEstavaDesfeito: result.alreadyUndone,
          situacao: result.status,
          quantidadeApagada: result.removed.length,
          quantidadeMantida: result.kept.length,
          apagados: result.removed.map(item),
          mantidos: result.kept.map((kept) => ({ ...item(kept), motivo: kept.message })),
        }
      } catch (error) {
        if (isImportError(error)) throw new ToolError(error.message)
        throw error
      }
    },
  }),

  defineTool<ImportacaoDeps, z.ZodObject<Record<string, never>>>({
    name: 'listar_mapeamentos_de_csv',
    title: 'Listar mapeamentos de CSV',
    description:
      'Contas com colunas de CSV salvas, reaplicadas sozinhas na próxima planilha com o mesmo cabeçalho.',
    write: false,
    schema: z.object({}),
    async run(deps, ctx) {
      const mappings = await deps.listCsvMappings(ctx.userId)
      return {
        mapeamentos: mappings.map((saved) => ({
          conta: saved.accountName,
          atualizadoEm: saved.updatedAt,
          colunas: saved.mapping,
        })),
      }
    },
  }),

  defineTool<ImportacaoDeps, z.ZodObject<{ conta: z.ZodString }>>({
    name: 'remover_mapeamento_de_csv',
    title: 'Remover mapeamento de CSV',
    description:
      'Esquece as colunas salvas de uma conta; a próxima planilha passa pelo reconhecimento automático ou pede o mapeamento de novo.',
    write: true,
    destructive: true,
    schema: z.object({ conta: z.string().min(1).describe('Nome da conta.') }),
    async run(deps, ctx, args) {
      const saved = (await deps.listCsvMappings(ctx.userId)).find(
        (candidate) => norm(candidate.accountName) === norm(args.conta),
      )
      if (!saved) throw new ToolError(`Não há mapeamento salvo para a conta ${args.conta}.`)
      await deps.removeCsvMapping(ctx.userId, saved.accountId)
      return { removido: true, conta: saved.accountName }
    },
  }),
]
