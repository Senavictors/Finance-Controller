/**
 * Tools de importações (FC2-F4-07, ADR-025/033): histórico, desfazer lote e mapeamentos de CSV.
 * Só traduz nomes e formatos: as regras moram nos use-cases de `imports`.
 */
import { z } from 'zod'

import { isImportError } from '@/server/modules/imports'
import type {
  ImportFileInput,
  ImportFileResult,
} from '@/server/modules/imports/application/import-file'
import { csvMappingSchema } from '@/server/modules/imports/domain/file/csv-mapping'
import { stripSensitive } from '@/server/modules/imports/domain/file/pdf/shared'
import { IMPORT_FILE_KINDS, isFileImportError } from '@/server/modules/imports/domain/file/types'
import type {
  ImportBatchSummary,
  SavedCsvMapping,
} from '@/server/modules/imports/application/ports'
import type { UndoImportResult, UndoItem } from '@/server/modules/imports/application/undo-batch'

import {
  CONFIRM_DUPLICATES_HELP,
  TRANSFER_ACCOUNTS_HELP,
  duplicateReason,
  possibleDuplicate,
  settlementReport,
} from '../import-report'
import { ToolError, defineTool, norm, reais } from '../kit'
import type { DomainTool } from '../kit'

export interface ImportacaoDeps {
  /** Só as contas ativas. */
  listAccounts(userId: string): Promise<Array<{ id: string; name: string }>>
  importFile(userId: string, input: ImportFileInput): Promise<ImportFileResult>
  listBatches(userId: string, limit: number): Promise<ImportBatchSummary[]>
  undoBatch(userId: string, input: { batchId: string; dryRun: boolean }): Promise<UndoImportResult>
  listCsvMappings(userId: string): Promise<SavedCsvMapping[]>
  removeCsvMapping(userId: string, accountId: string): Promise<boolean>
  /** Só para contar: os valores não saem em resposta nenhuma. */
  ownerIdentifiers(userId: string): Promise<{ names: string[]; cnpjs: string[] }>
}

const item = ({ transactionId, date, amountCents, description }: UndoItem) => ({
  id: transactionId,
  data: date,
  valor: reais(amountCents),
  descricao: description,
})

const duplicate = (entry: ImportFileResult['duplicateEntries'][number]) => ({
  identificador: entry.externalId,
  data: entry.date,
  valor: reais(entry.amountCents),
  descricao: entry.description,
  lancamentoId: entry.transactionId,
  ...duplicateReason(entry.reason),
})

const discarded = (entry: ImportFileResult['duplicateEntries'][number]) => ({
  ...duplicate(entry),
  podeForcar: entry.forceable,
})

/** A amostra de CSV volta para o agente montar o mapping: sem CPF, conta nem cartão. */
function redactSample(details: unknown): unknown {
  const sample = details as { headers?: string[]; sampleRows?: string[][] } | undefined
  if (!sample) return details
  // Sem cabeçalho no arquivo, `headers` é a primeira linha de dados.
  return {
    ...sample,
    headers: sample.headers?.map(stripSensitive),
    sampleRows: sample.sampleRows?.map((row) => row.map(stripSensitive)),
  }
}

/** O corpo do MCP é limitado a 4 MB e o base64 cresce um terço. */
export const MAX_TOOL_FILE_BYTES = 3_000_000

const PDF_PASSWORD_MESSAGE =
  'PDF protegido por senha só pode ser importado pela tela (Mais > Importar).'

function decodeFile(content: string): Uint8Array {
  const text = content.replace(/^data:[^,]*;base64,/, '').replace(/\s+/g, '')
  // Pelo comprimento, antes de validar e alocar os bytes.
  const size =
    Math.floor((text.length * 3) / 4) - (text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0)
  if (size > MAX_TOOL_FILE_BYTES) {
    throw new ToolError(
      'Arquivo maior que 3 MB, o limite pelo conector. Exporte um período menor ou use a tela.',
    )
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
    throw new ToolError('contentBase64 não é um base64 válido.')
  }
  return new Uint8Array(Buffer.from(text, 'base64'))
}

const importFileSchema = z.object({
  account: z.string().min(1).max(60).describe('Nome da conta ou cartão de destino.'),
  contentBase64: z.string().min(1).describe('Conteúdo do arquivo em base64 (até 3 MB).'),
  filename: z.string().max(200).optional().describe('Só informativo; o formato vem do conteúdo.'),
  kind: z.enum(IMPORT_FILE_KINDS).optional().describe('Sem ele o formato é detectado.'),
  mapping: csvMappingSchema.optional().describe('Colunas do CSV, índices a partir de 0.'),
  saveMapping: z
    .boolean()
    .optional()
    .describe('Guarda o mapping informado para a conta ao gravar (padrão true).'),
  forcarDuplicados: z
    .array(z.string().min(1).max(300))
    .max(100)
    .optional()
    .describe(
      'identificador de itens de duplicados (podeForcar true) a gravar mesmo assim, por serem compras legítimas repetidas.',
    ),
  confirmarPossiveisDuplicados: z
    .array(z.string().min(1).max(300))
    .max(100)
    .optional()
    .describe(CONFIRM_DUPLICATES_HELP),
  contasDasTransferencias: z
    .array(
      z.object({
        identificador: z.string().min(1).max(300),
        conta: z.string().min(1).max(60),
      }),
    )
    .max(100)
    .optional()
    .describe(TRANSFER_ACCOUNTS_HELP),
  dryRun: z.boolean().default(true).describe('true: só a prévia, nada é gravado.'),
})

const importFileTool = defineTool<ImportacaoDeps, typeof importFileSchema>({
  name: 'importar_arquivo',
  title: 'Importar extrato ou fatura por arquivo',
  description: [
    'Importa um arquivo OFX, CSV ou PDF sem senha para uma conta, igual à tela Importar. Comece com dryRun=true (padrão), mostre a prévia ao dono e só então chame com dryRun=false.',
    'Reenviar o mesmo arquivo não duplica. Também é reconhecido o que já entrou por importar_lancamentos, pela tela ou por tool com a mesma conta, data, valor e descrição: aparece em duplicados e não é gravado.',
    'possiveisDuplicados (outra descrição, ou a soma de lançamentos do dia) NÃO é gravado: mostre ao dono e reenvie com confirmarPossiveisDuplicados só o que for outro lançamento.',
    'Na prévia, as listas abaixo dizem o que SERÁ feito. transferenciasReconhecidas: par sem ambiguidade com outra conta, vira transferência (converte o lado existente). transferenciasPossiveis: confirme com o dono e use aplicar_sugestao_de_transferencia. transferenciasSemPar: falta importar o outro lado. pagamentosDeFaturaReconhecidos: saída na conta e crédito no cartão. pagamentosDeFaturaPendentes: não gravado, use pagar_fatura. estornosVinculados: estorno ligado à compra, sai da categoria dela.',
    'Contraparte que é o próprio dono (situacao_dos_identificadores_do_dono) nunca vira gasto nem renda: vira transferência ou fica em transferenciasSemPar (gravado=false); resolva com contasDasTransferencias.',
    'Diga ao dono o saldoDivergenteDoBanco e siga o oQueFazer de cada item.',
    'A simulação lista os duplicados: se algum for compra legítima repetida (confirme com o dono), reenvie o mesmo arquivo com forcarDuplicados contendo o identificador dele. Reenvio do mesmo item nunca é forçado (podeForcar false), e repetir a chamada não grava de novo.',
    'A resposta da gravação traz loteId; desfazer_importacao desfaz o lote. Se nada novo foi gravado, loteId vem null, aviso explica e loteAnteriorId aponta a importação original: não a desfaça por causa disso.',
    'CSV com colunas não reconhecidas devolve precisaDeMapeamento com os cabeçalhos: repita com mapping. PDF protegido por senha só pela tela: não peça a senha.',
  ].join(' '),
  write: true,
  schema: importFileSchema,
  async run(deps, ctx, args) {
    const account = (await deps.listAccounts(ctx.userId)).find(
      (candidate) => norm(candidate.name) === norm(args.account),
    )
    if (!account) throw new ToolError(`Conta não encontrada: ${args.account}.`)
    try {
      const result = await deps.importFile(ctx.userId, {
        bytes: decodeFile(args.contentBase64),
        accountId: account.id,
        kind: args.kind,
        mapping: args.mapping,
        saveMapping: args.saveMapping,
        forceDuplicates: args.forcarDuplicados,
        confirmPossibleDuplicates: args.confirmarPossiveisDuplicados,
        transferAccounts: args.contasDasTransferencias?.map((choice) => ({
          externalId: choice.identificador,
          account: choice.conta,
        })),
        dryRun: args.dryRun,
      })
      return {
        previa: result.dryRun,
        formato: result.kind,
        conta: account.name,
        loteId: result.batchId,
        ...(result.previousBatchId ? { loteAnteriorId: result.previousBatchId } : {}),
        ...(result.notice ? { aviso: result.notice } : {}),
        linhas: result.counts.total,
        novos: result.counts.new,
        jaExistentes: result.counts.duplicate,
        duplicados: result.duplicateEntries.map(discarded),
        possiveisDuplicados: result.possibleDuplicates.map(possibleDuplicate),
        ...settlementReport(result),
        linhasDeixadasDeFora: result.ignoredLines.map((line) => ({
          data: line.date,
          valor: reais(line.amountCents),
          descricao: line.description,
          motivo:
            line.reason === 'ZERO_AMOUNT'
              ? 'valor zero'
              : line.reason === 'CARD_PAYMENT_PENDING'
                ? 'pagamento de fatura pendente'
                : 'não é gasto nem renda',
        })),
        noPeriodoConferido: result.reconciledPeriodEntries.map((entry) => ({
          identificador: entry.externalId,
          data: entry.date,
          valor: reais(entry.amountCents),
          descricao: entry.description,
          conta: entry.account,
          conferidaAte: entry.reconciledUntil,
          ...(entry.needsForce ? { precisaForcar: true } : {}),
        })),
        totalNoPeriodoConferido: result.reconciledPeriodTotal,
        foraPorPeriodoConferido: result.skippedByReconciledPeriod,
        ignorados: result.counts.ignored,
        comErro: result.counts.error,
        semCategoria: result.counts.uncategorized,
        periodo: result.period,
        avisos: result.warnings.map((warning) => warning.message),
        previstosConfirmados: result.matchedPlanned,
        previstosPossiveis: result.pendingMatches.map((pending) => ({
          lancamentoId: pending.transactionId,
          candidatos: pending.candidates.map((candidate) => ({
            id: candidate.id,
            nome: candidate.name,
            data: candidate.date,
            valor: reais(candidate.amount),
          })),
        })),
        fatura: result.statement && {
          vencimento: result.statement.dueDate,
          fechamento: result.statement.closingDate,
          total: result.statement.totalCents === null ? null : reais(result.statement.totalCents),
        },
        usouMapeamentoSalvo: result.savedMapping,
      }
    } catch (error) {
      if (isFileImportError(error)) {
        if (error.code.startsWith('PDF_PASSWORD')) throw new ToolError(PDF_PASSWORD_MESSAGE)
        if (error.code === 'MAPPING_REQUIRED') {
          return {
            precisaDeMapeamento: true,
            mensagem: error.message,
            arquivo: redactSample(error.details),
          }
        }
        throw new ToolError(error.message)
      }
      if (isImportError(error)) throw new ToolError(error.message)
      throw error
    }
  },
})

export const IMPORTACAO_TOOLS: DomainTool<ImportacaoDeps>[] = [
  importFileTool,

  defineTool<ImportacaoDeps, z.ZodObject<Record<string, never>>>({
    name: 'situacao_dos_identificadores_do_dono',
    title: 'Situação dos identificadores do dono',
    description:
      'Diz só se o cadastro (nome e CNPJ do MEI) está preenchido e quantos itens tem. Ele serve para a importação reconhecer transferências entre contas do dono. Só o dono preenche, na tela; não peça os valores na conversa.',
    write: false,
    schema: z.object({}),
    async run(deps, ctx) {
      const { names, cnpjs } = await deps.ownerIdentifiers(ctx.userId)
      return {
        configurado: names.length + cnpjs.length > 0,
        quantidadeDeNomes: names.length,
        quantidadeDeCnpjs: cnpjs.length,
        instrucao: 'Preencha no app, em Mais → Meus identificadores.',
      }
    },
  }),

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
      'Apaga os lançamentos de um lote que não foram alterados à mão, conciliados, convertidos em transferência depois ou usados para confirmar um previsto; os mantidos vêm com o motivo. Também desfaz as transferências e pagamentos de fatura que a própria importação fez (voltaramAoQueEram, com id novo). Comece com dryRun=true (padrão), mostre a prévia ao dono e só depois chame com dryRun=false. Contas e categorias criadas pelo lote permanecem.',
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
          voltaramAoQueEram: result.restored.map(item),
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
