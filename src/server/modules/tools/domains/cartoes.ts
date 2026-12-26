/**
 * Tools de cartão de crédito (FC2-EX-02, ADR-025/ADR-033): faturas, compras, parcelas e
 * pagamentos. Invólucro fino sobre o módulo `cards`; nenhuma regra de negócio nem Prisma aqui.
 */
import { z } from 'zod'

import type { RunOnce } from '@/server/modules/idempotency'
import {
  MAX_INSTALLMENTS,
  isCardsError,
  type CardsService,
  type PurchaseWithInstallments,
  type StatementSummary,
} from '@/server/modules/cards'
import { isLedgerError } from '@/server/modules/ledger'

import {
  RETRY_HINT,
  ToolError,
  dateString,
  defineTool,
  norm,
  reais,
  toDay,
  toNoonUtc,
  once,
  operationKey,
} from '../kit'
import type { DomainTool } from '../kit'

export interface CartoesDeps {
  runOnce: RunOnce
  listAccounts(
    userId: string,
  ): Promise<Array<{ id: string; name: string; type: string; isArchived: boolean }>>
  listCategories(
    userId: string,
  ): Promise<Array<{ id: string; key: string; name: string; type: string }>>
  listPurchases(userId: string, accountId: string): Promise<PurchaseWithInstallments[]>
  getCardOverview(userId: string, accountId: string): ReturnType<CardsService['getCardOverview']>
  listStatements(userId: string, accountId: string): ReturnType<CardsService['listStatements']>
  getStatementDetail(
    userId: string,
    statementId: string,
  ): ReturnType<CardsService['getStatementDetail']>
  createCardPurchase(
    userId: string,
    input: Parameters<CardsService['createCardPurchase']>[1],
  ): ReturnType<CardsService['createCardPurchase']>
  /** Compra à vista assume a ocorrência da assinatura, em vez de somar (FC2-EX-13). */
  adoptOccurrence?(userId: string, transactionId: string): Promise<void>
  deleteCardPurchase(
    userId: string,
    purchaseId: string,
  ): ReturnType<CardsService['deleteCardPurchase']>
  payStatement(
    userId: string,
    input: Parameters<CardsService['payStatement']>[1],
  ): ReturnType<CardsService['payStatement']>
  moveTransactionToStatement(
    userId: string,
    input: Parameters<CardsService['moveTransactionToStatement']>[1],
  ): ReturnType<CardsService['moveTransactionToStatement']>
  refundCardTransaction(
    userId: string,
    input: Parameters<CardsService['refundCardTransaction']>[1],
  ): ReturnType<CardsService['refundCardTransaction']>
  advanceInstallments(
    userId: string,
    input: Parameters<CardsService['advanceInstallments']>[1],
  ): ReturnType<CardsService['advanceInstallments']>
  rebuildCardStatements(
    userId: string,
    input: Parameters<CardsService['rebuildCardStatements']>[1],
  ): ReturnType<CardsService['rebuildCardStatements']>
}

const cardName = z.string().min(1).describe('Nome da conta do cartão de crédito.')
const id = z.string().min(1).max(64)
const month = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .describe('Fatura no formato AAAA-MM (mês do VENCIMENTO).')
const day = dateString.refine(
  (value) => !Number.isNaN(toNoonUtc(value).getTime()) && toDay(toNoonUtc(value)) === value,
  'Data inexistente no calendário.',
)
const cents = z.number().int().positive().max(2_000_000_000)
const description = z.string().trim().min(1).max(255)

/** Fatura indicada por id ou por cartão + mês de vencimento. */
const statementRef = {
  statementId: id.optional().describe('Id da fatura (de listar_faturas).'),
  card: cardName.optional().describe('Nome do cartão; use junto com month se não tiver o id.'),
  month: month.optional(),
}

/** Erros de regra dos módulos viram `ToolError` (mensagem em pt-BR); o resto segue adiante. */
async function guard<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (isCardsError(error) || isLedgerError(error)) throw new ToolError(error.message)
    throw error
  }
}

async function findAccount(deps: CartoesDeps, userId: string, name: string) {
  const wanted = norm(name)
  const matches = (await deps.listAccounts(userId)).filter((a) => norm(a.name) === wanted)
  const active = matches.filter((a) => !a.isArchived)
  const pool = active.length > 0 ? active : matches
  if (pool.length === 0) throw new ToolError(`Conta não encontrada: ${name}.`)
  if (pool.length > 1) throw new ToolError(`Há mais de uma conta chamada ${name}.`)
  return pool[0]!
}

async function findCard(deps: CartoesDeps, userId: string, name: string) {
  const account = await findAccount(deps, userId, name)
  if (account.type !== 'CREDIT_CARD') {
    throw new ToolError(`A conta ${account.name} não é um cartão de crédito.`)
  }
  return account
}

async function findStatementId(
  deps: CartoesDeps,
  userId: string,
  ref: { statementId?: string; card?: string; month?: string },
): Promise<string> {
  if (ref.statementId) return ref.statementId
  if (!ref.card || !ref.month) throw new ToolError('Informe statementId, ou card e month.')
  const card = await findCard(deps, userId, ref.card)
  const statements = await deps.listStatements(userId, card.id)
  const found = statements.find((s) => s.statementKey === ref.month)
  if (!found) throw new ToolError(`O cartão ${card.name} não tem fatura em ${ref.month}.`)
  return found.id
}

const statementOut = (s: Omit<StatementSummary, 'id' | 'accountId'> & { id: string | null }) => ({
  id: s.id,
  fatura: s.statementKey,
  inicio: toDay(s.periodStart),
  fim: toDay(s.periodEnd),
  fechamento: toDay(s.closingDate),
  vencimento: toDay(s.dueDate),
  diasParaVencer: s.daysToDue,
  total: reais(s.total),
  pago: reais(s.paid),
  emAberto: reais(s.open),
  creditoAFavor: reais(s.creditBalance),
  situacao: s.status,
  previstoAteFechamento: reais(s.predicted),
})

export const CARTOES_TOOLS: DomainTool<CartoesDeps>[] = [
  defineTool({
    name: 'resumo_do_cartao',
    title: 'Resumo do cartão de crédito',
    description:
      'Limite, usado (dívida real, pode passar do limite; o excedente vem também em acimaDoLimite e disponivel fica 0), disponível, fatura atual, faturas anteriores em aberto, próximas faturas e parcelas futuras por mês de um cartão. Valores em reais. Em cada fatura, total e emAberto contam só o que já foi cobrado (inclui parcelas de compras feitas); previstoAteFechamento é a assinatura ou recorrência ainda não cobrada, que não entra neles. Situação: OPEN aberta, CLOSED fechada, PAID nada a pagar, OVERDUE vencida.',
    write: false,
    schema: z.object({ card: cardName }),
    run: (deps: CartoesDeps, ctx, args) =>
      guard(async () => {
        const card = await findCard(deps, ctx.userId, args.card)
        const overview = await deps.getCardOverview(ctx.userId, card.id)
        const { summary } = overview
        return {
          cartao: card.name,
          hoje: toDay(overview.today),
          diaDeFechamento: overview.days.closingDay,
          diaDeVencimento: overview.days.dueDay,
          limite: reais(summary.limit),
          usado: reais(summary.used),
          disponivel: reais(summary.available),
          acimaDoLimite: reais(summary.excess),
          faturaAtual: statementOut(overview.current),
          anterioresEmAberto: overview.openPrevious.statements.map(statementOut),
          proximasFaturas: overview.upcoming.map(statementOut),
          parcelasFuturasPorMes: overview.installmentsByMonth.map((m) => ({
            fatura: m.statementKey,
            valor: reais(m.amount),
            parcelas: m.count,
          })),
          totalDeParcelasAVencer: reais(summary.installmentsRemainingAmount),
        }
      }),
  }),
  defineTool({
    name: 'listar_faturas',
    title: 'Listar faturas do cartão',
    description:
      'Todas as faturas de um cartão, da mais recente para a mais antiga, com id, período, vencimento, total, pago, emAberto e situação. total e emAberto contam só o já cobrado; previstoAteFechamento (assinaturas e recorrências ainda não cobradas) vem à parte. Valores em reais.',
    write: false,
    schema: z.object({ card: cardName }),
    run: (deps: CartoesDeps, ctx, args) =>
      guard(async () => {
        const card = await findCard(deps, ctx.userId, args.card)
        const statements = await deps.listStatements(ctx.userId, card.id)
        return { cartao: card.name, faturas: statements.map(statementOut) }
      }),
  }),
  defineTool({
    name: 'detalhar_fatura',
    title: 'Detalhar uma fatura',
    description:
      'Lançamentos de uma fatura (compras, parcelas, estornos e pagamentos) e os totais. Os totais contam só o já cobrado; previstoAteFechamento soma os lançamentos com previsto=true (recorrência ainda não cobrada). Informe statementId, ou card e month. O id de cada lançamento serve para mover_lancamento_de_fatura e estornar_compra_no_cartao; compraId serve para excluir_compra_no_cartao. Valores em reais, assinados (negativo = cobrança).',
    write: false,
    schema: z.object(statementRef),
    run: (deps: CartoesDeps, ctx, args) =>
      guard(async () => {
        const statementId = await findStatementId(deps, ctx.userId, args)
        const detail = await deps.getStatementDetail(ctx.userId, statementId)
        const [purchases, categories] = await Promise.all([
          deps.listPurchases(ctx.userId, detail.statement.accountId),
          deps.listCategories(ctx.userId),
        ])
        const categoryName = new Map(categories.map((c) => [c.id, c.name]))
        const byTxn = new Map(
          purchases.flatMap((p) =>
            p.installments.map(
              (i) =>
                [
                  i.ledgerTransactionId,
                  { compraId: p.id, parcela: `${i.installmentNumber}/${p.installmentCount}` },
                ] as const,
            ),
          ),
        )
        const predicted = new Set(detail.predictedIds)
        return {
          cartao: detail.card.name,
          fatura: statementOut(detail.statement),
          lancamentos: detail.items.map((txn) => ({
            id: txn.id,
            data: toDay(txn.date),
            descricao: txn.description,
            valor: reais(txn.amount),
            tipo: txn.kind,
            situacao: txn.status,
            previsto: predicted.has(txn.id),
            categoria: txn.categoryId ? (categoryName.get(txn.categoryId) ?? null) : null,
            compraId: byTxn.get(txn.id)?.compraId ?? null,
            parcela: byTxn.get(txn.id)?.parcela ?? null,
          })),
        }
      }),
  }),
  defineTool({
    name: 'listar_compras_parceladas',
    title: 'Listar compras parceladas',
    description:
      'Compras parceladas de um cartão, com o id da compra e cada parcela (número, data, valor, se foi antecipada). Por padrão só as que ainda têm parcelas a vencer; includeFinished traz todas. Valores em reais.',
    write: false,
    schema: z.object({ card: cardName, includeFinished: z.boolean().optional() }),
    run: (deps: CartoesDeps, ctx, args) =>
      guard(async () => {
        const card = await findCard(deps, ctx.userId, args.card)
        const overview = await deps.getCardOverview(ctx.userId, card.id)
        const active = new Map(overview.activePurchases.map((p) => [p.purchaseId, p]))
        const purchases = (await deps.listPurchases(ctx.userId, card.id)).filter(
          (p) => p.installmentCount >= 2 && (args.includeFinished || active.has(p.id)),
        )
        return {
          cartao: card.name,
          compras: purchases.map((p) => {
            const open = active.get(p.id)
            return {
              compraId: p.id,
              descricao: p.description,
              data: toDay(p.purchaseDate),
              total: reais(p.totalAmount),
              quantidadeDeParcelas: p.installmentCount,
              parcelasAVencer: open?.remainingCount ?? 0,
              valorAVencer: reais(open?.remainingAmount ?? 0),
              ultimaFatura: open?.lastStatementKey ?? null,
              parcelas: p.installments.map((i) => ({
                numero: i.installmentNumber,
                dataOriginal: toDay(i.originalDate),
                valor: reais(i.originalAmount),
                antecipada: i.advanceId !== null,
              })),
            }
          }),
        }
      }),
  }),
  defineTool({
    name: 'criar_compra_no_cartao',
    title: 'Criar compra no cartão',
    description:
      'Registra uma compra no cartão, à vista ou parcelada. amountCents é o valor TOTAL em centavos (R$ 120,00 = 12000). Cada parcela entra na fatura do ciclo correspondente. ' +
      RETRY_HINT,
    write: true,
    schema: z.object({
      card: cardName,
      date: day.describe('Data da compra, AAAA-MM-DD.'),
      amountCents: cents.describe('Valor total da compra, em centavos.'),
      installments: z
        .number()
        .int()
        .min(1)
        .max(MAX_INSTALLMENTS)
        .optional()
        .describe('Número de parcelas; padrão 1 (à vista).'),
      description: description.describe('Estabelecimento ou descrição curta.'),
      category: z.string().min(1).optional().describe('Chave ou nome de uma categoria de gasto.'),
      notes: z.string().trim().max(2000).optional(),
      merchantId: id.optional().describe('Id do estabelecimento.'),
      clientRequestId: operationKey,
    }),
    run: (deps: CartoesDeps, ctx, args) =>
      guard(async () => {
        const card = await findCard(deps, ctx.userId, args.card)
        let categoryId: string | undefined
        if (args.category !== undefined) {
          const wanted = norm(args.category)
          const found = (await deps.listCategories(ctx.userId)).find(
            (c) => c.type === 'EXPENSE' && (norm(c.key) === wanted || norm(c.name) === wanted),
          )
          if (!found) throw new ToolError(`Categoria de gasto não encontrada: ${args.category}.`)
          categoryId = found.id
        }
        const { value: result, tag } = await once(
          deps.runOnce,
          ctx.userId,
          'criar_compra_no_cartao',
          args.clientRequestId,
          async () => {
            const created = await deps.createCardPurchase(ctx.userId, {
              accountId: card.id,
              amount: args.amountCents,
              installmentCount: args.installments ?? 1,
              date: toNoonUtc(args.date),
              description: args.description,
              categoryId,
              notes: args.notes,
              ...(args.merchantId ? { merchantId: args.merchantId } : {}),
            })
            if (created.installments.length === 1) {
              try {
                await deps.adoptOccurrence?.(ctx.userId, created.installments[0]!.transactionId)
              } catch (error) {
                // A compra já foi gravada: falha no matching não pode virar reenvio.
                console.error('[tools] matching de previsto falhou', (error as Error).name)
              }
            }
            return created
          },
        )
        return {
          ...tag,
          compraId: result.purchase.id,
          cartao: card.name,
          total: reais(result.purchase.totalAmount),
          parcelas: result.installments.map((i) => ({
            numero: i.installmentNumber,
            valor: reais(i.amount),
            data: toDay(i.date),
            fatura: i.statementKey,
            lancamentoId: i.transactionId,
          })),
          limiteEstourado: result.limitWarning === 'LIMIT_EXCEEDED',
        }
      }),
  }),
  defineTool({
    name: 'excluir_compra_no_cartao',
    title: 'Excluir compra no cartão',
    description:
      'Apaga de forma definitiva uma compra do cartão com todas as parcelas. Recusada se houver parcela em fatura já paga ou estorno registrado. purchaseId vem de detalhar_fatura (compraId) ou listar_compras_parceladas.',
    write: true,
    destructive: true,
    schema: z.object({ purchaseId: id }),
    run: (deps: CartoesDeps, ctx, args) =>
      guard(async () => {
        const result = await deps.deleteCardPurchase(ctx.userId, args.purchaseId)
        return {
          ok: true,
          compraId: result.purchaseId,
          lancamentosApagados: result.deletedTransactionIds.length,
          faturas: result.statements.map(statementOut),
        }
      }),
  }),
  defineTool({
    name: 'pagar_fatura',
    title: 'Pagar fatura do cartão',
    description:
      'Paga uma fatura (total ou parcial, até o valor em aberto, que não inclui o previsto) a partir de uma conta que não seja cartão. Informe statementId, ou card e month. Cria uma transferência que não conta como gasto. Dois pagamentos parciais iguais de propósito exigem clientRequestId diferentes. ' +
      RETRY_HINT,
    write: true,
    schema: z.object({
      ...statementRef,
      sourceAccount: z.string().min(1).describe('Nome da conta de onde sai o dinheiro.'),
      amountCents: cents.describe('Valor pago, em centavos.'),
      date: day.describe('Data do pagamento, AAAA-MM-DD. Futura fica como prevista.'),
      description: description.optional(),
      clientRequestId: operationKey,
    }),
    run: (deps: CartoesDeps, ctx, args) =>
      guard(async () => {
        const source = await findAccount(deps, ctx.userId, args.sourceAccount)
        const statementId = await findStatementId(deps, ctx.userId, args)
        const { value: result, tag } = await once(
          deps.runOnce,
          ctx.userId,
          'pagar_fatura',
          args.clientRequestId,
          () =>
            deps.payStatement(ctx.userId, {
              statementId,
              sourceAccountId: source.id,
              amount: args.amountCents,
              date: toNoonUtc(args.date),
              description: args.description,
            }),
        )
        return {
          ...tag,
          ok: true,
          lancamentoNaOrigemId: result.sourceTransactionId,
          lancamentoNoCartaoId: result.cardTransactionId,
          fatura: statementOut(result.statement),
          avisoDeSaldo: result.overdraftWarning,
        }
      }),
  }),
  defineTool({
    name: 'mover_lancamento_de_fatura',
    title: 'Mover lançamento para outra fatura',
    description:
      'Move uma compra, parcela, tarifa ou estorno para outra fatura do mesmo cartão (quando o banco lançou em outro mês). Não muda data nem valor. Fatura paga não cede nem recebe. transactionId vem de detalhar_fatura.',
    write: true,
    schema: z.object({ transactionId: id, targetMonth: month }),
    run: (deps: CartoesDeps, ctx, args) =>
      guard(async () => {
        const result = await deps.moveTransactionToStatement(ctx.userId, {
          transactionId: args.transactionId,
          targetStatementKey: args.targetMonth,
        })
        return {
          ok: true,
          lancamentoId: result.transaction.id,
          origem: result.from ? statementOut(result.from) : null,
          destino: statementOut(result.to),
        }
      }),
  }),
  defineTool({
    name: 'estornar_compra_no_cartao',
    title: 'Estornar compra no cartão',
    description:
      'Registra um estorno (crédito) total ou parcial de uma cobrança do cartão, abatendo a fatura. transactionId é o lançamento original (detalhar_fatura). ' +
      RETRY_HINT,
    write: true,
    schema: z.object({
      transactionId: id,
      amountCents: cents.describe('Valor estornado, em centavos.'),
      date: day.describe('Data do estorno, AAAA-MM-DD.'),
      month: month.optional().describe('Fatura do crédito; padrão: a do ciclo da data.'),
      description: description.optional(),
      clientRequestId: operationKey,
    }),
    run: (deps: CartoesDeps, ctx, args) =>
      guard(async () => {
        const { value: result, tag } = await once(
          deps.runOnce,
          ctx.userId,
          'estornar_compra_no_cartao',
          args.clientRequestId,
          () =>
            deps.refundCardTransaction(ctx.userId, {
              originalTransactionId: args.transactionId,
              amount: args.amountCents,
              date: toNoonUtc(args.date),
              statementKey: args.month,
              description: args.description,
            }),
        )
        return {
          ...tag,
          ok: true,
          lancamentoId: result.transaction.id,
          fatura: statementOut(result.statement),
          aindaEstornavel: reais(result.refundableRemaining),
        }
      }),
  }),
  defineTool({
    name: 'antecipar_parcelas',
    title: 'Antecipar parcelas',
    description:
      'Antecipa parcelas futuras de uma compra, com desconto opcional. As parcelas passam para a fatura da data informada e o desconto entra como crédito. Não há como desfazer por tool, só excluindo a compra inteira. purchaseId e números vêm de listar_compras_parceladas. ' +
      RETRY_HINT,
    write: true,
    schema: z.object({
      purchaseId: id,
      installmentNumbers: z.array(z.number().int().min(1).max(MAX_INSTALLMENTS)).min(1),
      date: day.describe('Data da antecipação, AAAA-MM-DD.'),
      discountCents: z
        .number()
        .int()
        .min(0)
        .max(2_000_000_000)
        .optional()
        .describe('Desconto total obtido, em centavos; padrão 0.'),
      notes: z.string().trim().max(2000).optional(),
      clientRequestId: operationKey,
    }),
    run: (deps: CartoesDeps, ctx, args) =>
      guard(async () => {
        const { value: result, tag } = await once(
          deps.runOnce,
          ctx.userId,
          'antecipar_parcelas',
          args.clientRequestId,
          () =>
            deps.advanceInstallments(ctx.userId, {
              purchaseId: args.purchaseId,
              installmentNumbers: args.installmentNumbers,
              date: toNoonUtc(args.date),
              discountAmount: args.discountCents ?? 0,
              notes: args.notes,
            }),
        )
        return {
          ...tag,
          ok: true,
          valorOriginal: reais(result.advance.totalOriginalAmount),
          valorPago: reais(result.advance.totalPaidAmount),
          desconto: reais(result.advance.totalDiscountAmount),
          faturas: result.statements.map(statementOut),
        }
      }),
  }),
  defineTool({
    name: 'recalcular_faturas',
    title: 'Recalcular faturas do cartão',
    description:
      'Reaplica os dias atuais de fechamento e vencimento às faturas sem pagamento (use depois de mudar esses dias). Faturas pagas e lançamentos movidos à mão não mudam. Pode demorar até 2 minutos.',
    write: true,
    schema: z.object({ card: cardName }),
    run: (deps: CartoesDeps, ctx, args) =>
      guard(async () => {
        const card = await findCard(deps, ctx.userId, args.card)
        const result = await deps.rebuildCardStatements(ctx.userId, { accountId: card.id })
        return {
          cartao: card.name,
          lancamentosMovidos: result.moved,
          lancamentosMantidos: result.skipped,
          faturasAtualizadas: result.statementsUpdated,
          faturasRemovidas: result.statementsRemoved,
          faturas: result.statements.map(statementOut),
        }
      }),
  }),
]
