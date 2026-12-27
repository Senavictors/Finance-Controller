/**
 * Tools de contas, categorias, lançamentos, transferências e conferência de saldo
 * (FC2-EX-02, ADR-025/033). Só traduz nomes e formatos: as regras moram nos use-cases.
 */
import { z } from 'zod'

import type { RunOnce } from '@/server/modules/idempotency'
import {
  ACCOUNT_TYPES,
  AccountError,
  type AccountTotals,
  type AccountView,
  type CreateAccountInput,
  type CreateAccountResult,
  type UpdateAccountInput,
  type UpdateAccountResult,
} from '@/server/modules/accounts'
import type { MatchIncomingResult } from '@/server/modules/recurring'
import { CategoryError, type CategoryNode, type CategoryRecord } from '@/server/modules/categories'
import {
  LedgerError,
  type BalanceAsOf,
  type CreateTransactionInput,
  type CreateTransferInput,
  isReservedTag,
  type LedgerTxn,
  type RefundLinks,
  type ReconcileAccountInput,
  type ReconciliationPreview,
  type ReconciliationRecord,
  type ReconciliationResult,
  type UpdateTransactionInput,
} from '@/server/modules/ledger'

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
import type { DomainTool, ToolContext } from '../kit'
import { expenseRef, partFields, refundedFields } from '../refund-fields'

export type CategoryCreate = {
  name: string
  type?: 'INCOME' | 'EXPENSE'
  parentId?: string | null
  nature?: 'MUST' | 'NEED' | 'WANT' | null
  icon?: string
  colorKey?: string
}

export type CategoryPatch = {
  name?: string
  nature?: 'MUST' | 'NEED' | 'WANT' | null
  icon?: string
  colorKey?: string
  isArchived?: boolean
  sortOrder?: number
}

export interface ContasDeps {
  runOnce: RunOnce
  /** Inclui as arquivadas. */
  listAccounts(
    userId: string,
    opts?: { excludeBusiness?: boolean },
  ): Promise<{ accounts: AccountView[]; totals: AccountTotals }>
  reorderAccounts(userId: string, ids: string[]): Promise<void>
  createAccount(userId: string, input: CreateAccountInput): Promise<CreateAccountResult>
  updateAccount(userId: string, id: string, patch: UpdateAccountInput): Promise<UpdateAccountResult>
  setAccountArchived(userId: string, id: string, archived: boolean): Promise<{ warnings: string[] }>
  deleteAccount(userId: string, id: string): Promise<void>
  /** Inclui as arquivadas. */
  listCategories(userId: string): Promise<CategoryRecord[]>
  createCategory(userId: string, input: CategoryCreate): Promise<CategoryNode>
  updateCategory(userId: string, id: string, patch: CategoryPatch): Promise<CategoryNode>
  /** Com `clientRequestId`, repetir a chamada devolve o mesmo lançamento (`duplicate`). */
  createTransaction(
    userId: string,
    input: CreateTransactionInput,
    clientRequestId?: string,
  ): Promise<{ transaction: LedgerTxn; duplicate: boolean; match?: MatchIncomingResult }>
  createTransfer(
    userId: string,
    input: CreateTransferInput,
    clientRequestId?: string,
  ): Promise<{ outgoingId: string; incomingId: string; duplicate: boolean }>
  getTransaction(userId: string, id: string): Promise<LedgerTxn>
  /** Vínculos de estorno e reembolso do lançamento (FC2-EX-22). */
  getRefundLinks(userId: string, id: string): Promise<RefundLinks>
  updateTransaction(userId: string, id: string, patch: UpdateTransactionInput): Promise<void>
  deleteTransaction(userId: string, id: string): Promise<void>
  /** Todos os lançamentos do período (todas as páginas). */
  listTransactions(userId: string, period: { from: Date; to: Date }): Promise<LedgerTxn[]>
  getBalanceAsOf(userId: string, accountId: string, date: Date): Promise<BalanceAsOf>
  reconcileAccount(
    userId: string,
    input: ReconcileAccountInput,
  ): Promise<ReconciliationPreview | ReconciliationResult>
  listReconciliations(userId: string, accountId: string): Promise<ReconciliationRecord[]>
}

const CARD_TXN_MESSAGE =
  'Cartão de crédito não aceita lançamento avulso: use criar_compra_no_cartao (tarifa e juros do cartão também entram por ela, como compra na fatura) ou estornar_compra_no_cartao para estorno.'

/** Converte erros de domínio (mensagens já em pt-BR) em `ToolError`; o resto segue como está. */
function tool<S extends z.ZodType>(definition: {
  name: string
  title: string
  description: string
  write: boolean
  destructive?: boolean
  schema: S
  run(deps: ContasDeps, ctx: ToolContext, args: z.infer<S>): Promise<unknown>
}): DomainTool<ContasDeps> {
  return defineTool<ContasDeps, S>({
    ...definition,
    async run(deps, ctx, args) {
      try {
        return await definition.run(deps, ctx, args)
      } catch (error) {
        if (error instanceof AccountError) {
          const details = Object.values(error.fields ?? {})
            .flatMap((messages) => messages ?? [])
            .join(' ')
          throw new ToolError(details ? `${error.message} ${details}` : error.message)
        }
        if (error instanceof CategoryError || error instanceof LedgerError) {
          throw new ToolError(error.message)
        }
        throw error
      }
    },
  })
}

const collapse = (value: string) => norm(value).replace(/\s+/g, ' ')

async function findAccount(deps: ContasDeps, userId: string, name: string): Promise<AccountView> {
  const { accounts } = await deps.listAccounts(userId)
  const found = accounts.find((account) => collapse(account.name) === collapse(name))
  if (!found) throw new ToolError(`Conta não encontrada: ${name}.`)
  return found
}

/** Por chave ou, se não houver, por nome; nome repetido exige a chave. */
async function findCategory(
  deps: ContasDeps,
  userId: string,
  reference: string,
  opts: { includeArchived?: boolean } = {},
): Promise<CategoryRecord> {
  const all = (await deps.listCategories(userId)).filter(
    (category) => opts.includeArchived || !category.isArchived,
  )
  const wanted = collapse(reference)
  const byKey = all.find((category) => category.key === wanted)
  if (byKey) return byKey
  const byName = all.filter((category) => collapse(category.name) === wanted)
  if (byName.length === 1) return byName[0]!
  if (byName.length === 0) throw new ToolError(`Categoria não encontrada: ${reference}.`)
  throw new ToolError(
    `Há mais de uma categoria "${reference}": informe a chave (${byName.map((c) => c.key).join(', ')}).`,
  )
}

const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())

const id = z.string().min(1)
const accountName = z.string().min(1).max(60).describe('Nome da conta.')
const cents = z.number().int().positive().max(2_000_000_000)
const signedCents = z.number().int().min(-2_000_000_000).max(2_000_000_000)
const day = z.number().int().min(1).max(31)
const status = z
  .enum(['CLEARED', 'PENDING', 'PLANNED'])
  .optional()
  .describe('CLEARED (padrão): já aconteceu. PENDING: a confirmar. PLANNED: previsto.')
const clientRequestId = z
  .string()
  .min(8)
  .max(100)
  .optional()
  .describe(
    'Identificador único deste pedido. Repetir a chamada com o mesmo valor não grava de novo.',
  )
const assetKey = z.string().min(1).max(40)
const tags = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .optional()
  .describe('A tag reservada "saldo-inicial" é ignorada.')
const reservedTagWarning = (values: string[] | undefined) =>
  values?.some(isReservedTag)
    ? { avisos: ['A tag "saldo-inicial" é reservada pelo sistema e foi ignorada.'] }
    : {}
const TXN_KIND_BY_INPUT = {
  expense: 'EXPENSE',
  income: 'INCOME',
  fee: 'FEE',
  interest: 'INTEREST',
  adjustment: 'ADJUSTMENT',
} as const
const nature = z
  .enum(['MUST', 'NEED', 'WANT'])
  .describe('MUST: obrigatório. NEED: necessário. WANT: desejo. Só em despesa.')

const accountSummary = (account: AccountView) => ({
  id: account.id,
  nome: account.name,
  tipo: account.type,
  saldo: reais(account.balance.current),
  saldoPrevisto: reais(account.balance.projected),
  arquivada: account.isArchived,
  emissor: account.issuerKey,
  bandeira: account.networkKey,
  cor: account.colorKey,
  icone: account.icon,
  ...(account.type === 'CREDIT_CARD'
    ? {
        limite: reais(account.creditLimit ?? 0),
        limiteDisponivel: reais(account.usage.available),
        diaFechamento: account.closingDay,
        diaVencimento: account.dueDay,
      }
    : {}),
  ...(account.overdraftLimit > 0 ? { chequeEspecial: reais(account.overdraftLimit) } : {}),
})

export const CONTAS_TOOLS: DomainTool<ContasDeps>[] = [
  tool({
    name: 'listar_contas',
    title: 'Contas e saldos',
    description:
      'Contas com tipo, saldo atual e previsto em reais; cartões trazem limite, limiteDisponivel (limite menos o limite usado: faturas em aberto e parcelas futuras, que pode diferir do saldo devido), fechamento e vencimento. Arquivadas só com includeArchived. excludeBusiness tira as contas PJ do total caixa (a lista continua completa).',
    write: false,
    schema: z.object({
      includeArchived: z.boolean().optional(),
      excludeBusiness: z.boolean().optional(),
    }),
    async run(deps, ctx, args) {
      const { accounts, totals } = await deps.listAccounts(ctx.userId, {
        excludeBusiness: args.excludeBusiness,
      })
      return {
        totais: {
          caixa: reais(totals.cash),
          investimentos: reais(totals.investments),
          dividaDeCartoes: reais(totals.cardDebt),
        },
        contas: accounts
          .filter((account) => args.includeArchived || !account.isArchived)
          .map(accountSummary),
      }
    },
  }),
  tool({
    name: 'criar_conta',
    title: 'Criar conta',
    description:
      'Cria uma conta. CREDIT_CARD exige creditLimitCents, closingDay e dueDay. openingBalanceCents é o saldo inicial assinado (em cartão, dívida existente, negativa, que entra na fatura aberta como "Saldo anterior"). ' +
      RETRY_HINT,
    write: true,
    schema: z.object({
      name: accountName,
      type: z.enum(ACCOUNT_TYPES),
      issuerKey: z.string().optional().describe('Chave do banco emissor.'),
      networkKey: assetKey.optional().describe('Chave da bandeira do cartão.'),
      colorKey: assetKey.optional().describe('Chave da cor.'),
      icon: assetKey.optional().describe('Chave do ícone.'),
      creditLimitCents: cents.optional(),
      closingDay: day.optional(),
      dueDay: day.optional(),
      overdraftLimitCents: z.number().int().min(0).max(2_000_000_000).optional(),
      openingBalanceCents: signedCents
        .optional()
        .describe(
          'Saldo inicial em centavos, com sinal. Em cartão é só a dívida que NÃO será lançada nem importada depois: importar as compras dessa mesma fatura dobra o valor.',
        ),
      openingDate: dateString.optional(),
      clientRequestId: operationKey,
    }),
    async run(deps, ctx, args) {
      const { value, tag } = await once(
        deps.runOnce,
        ctx.userId,
        'criar_conta',
        args.clientRequestId,
        () =>
          deps.createAccount(ctx.userId, {
            name: args.name,
            type: args.type,
            issuerKey: args.issuerKey,
            networkKey: args.networkKey,
            colorKey: args.colorKey,
            icon: args.icon,
            creditLimit: args.creditLimitCents,
            closingDay: args.closingDay,
            dueDay: args.dueDay,
            overdraftLimit: args.overdraftLimitCents,
            openingBalance: args.openingBalanceCents,
            openingDate: args.openingDate ? toNoonUtc(args.openingDate) : undefined,
          }),
      )
      return { ...tag, conta: accountSummary(value.account), avisos: value.warnings }
    },
  }),
  tool({
    name: 'atualizar_conta',
    title: 'Atualizar conta',
    description:
      'Altera nome, tipo (só sem lançamentos), emissor, bandeira, cor e ícone (null remove), limite, cheque especial, fechamento e vencimento. reativar true desarquiva.',
    write: true,
    schema: z.object({
      account: accountName,
      newName: z.string().min(1).max(60).optional(),
      type: z.enum(ACCOUNT_TYPES).optional(),
      issuerKey: z.string().nullish(),
      networkKey: assetKey.nullish(),
      colorKey: assetKey.nullish(),
      icon: assetKey.nullish(),
      creditLimitCents: cents.optional(),
      closingDay: day.optional(),
      dueDay: day.optional(),
      overdraftLimitCents: z.number().int().min(0).max(2_000_000_000).optional(),
      reativar: z.boolean().optional(),
    }),
    async run(deps, ctx, args) {
      const current = await findAccount(deps, ctx.userId, args.account)
      const patch: UpdateAccountInput = {
        ...(args.newName !== undefined ? { name: args.newName } : {}),
        ...(args.type !== undefined ? { type: args.type } : {}),
        ...(args.issuerKey !== undefined ? { issuerKey: args.issuerKey } : {}),
        ...(args.networkKey !== undefined ? { networkKey: args.networkKey } : {}),
        ...(args.colorKey !== undefined ? { colorKey: args.colorKey } : {}),
        ...(args.icon !== undefined ? { icon: args.icon } : {}),
        ...(args.creditLimitCents !== undefined ? { creditLimit: args.creditLimitCents } : {}),
        ...(args.closingDay !== undefined ? { closingDay: args.closingDay } : {}),
        ...(args.dueDay !== undefined ? { dueDay: args.dueDay } : {}),
        ...(args.overdraftLimitCents !== undefined
          ? { overdraftLimit: args.overdraftLimitCents }
          : {}),
      }
      const hasPatch = Object.keys(patch).length > 0
      if (!hasPatch && !args.reativar) throw new ToolError('Informe ao menos um campo para mudar.')
      if (args.reativar) await deps.setAccountArchived(ctx.userId, current.id, false)
      if (!hasPatch) return { ok: true, conta: current.name, reativada: true }
      const { account, warnings } = await deps.updateAccount(ctx.userId, current.id, patch)
      return { conta: accountSummary(account), avisos: warnings }
    },
  }),
  tool({
    name: 'reordenar_contas',
    title: 'Reordenar contas',
    description:
      'Define a ordem de exibição das contas. Informe nomes ou ids na ordem desejada; as não citadas seguem depois, na ordem atual.',
    write: true,
    schema: z.object({ accounts: z.array(z.string().min(1).max(64)).min(1).max(100) }),
    async run(deps, ctx, args) {
      const { accounts } = await deps.listAccounts(ctx.userId)
      const ordered = args.accounts.map((reference) => {
        const found =
          accounts.find((account) => account.id === reference) ??
          accounts.find((account) => collapse(account.name) === collapse(reference))
        if (!found) throw new ToolError(`Conta não encontrada: ${reference}.`)
        return found
      })
      await deps.reorderAccounts(
        ctx.userId,
        ordered.map((account) => account.id),
      )
      return { ok: true, ordem: ordered.map((account) => account.name) }
    },
  }),
  tool({
    name: 'arquivar_conta',
    title: 'Arquivar conta',
    description:
      'Arquiva a conta, preservando o histórico. Para desfazer, use atualizar_conta com reativar.',
    write: true,
    schema: z.object({ account: accountName }),
    async run(deps, ctx, args) {
      const current = await findAccount(deps, ctx.userId, args.account)
      const { warnings } = await deps.setAccountArchived(ctx.userId, current.id, true)
      return { ok: true, conta: current.name, avisos: warnings }
    },
  }),
  tool({
    name: 'excluir_conta',
    title: 'Excluir conta',
    description:
      'Apaga de forma definitiva uma conta sem lançamentos além do saldo inicial. Com histórico, use arquivar_conta.',
    write: true,
    destructive: true,
    schema: z.object({ account: accountName }),
    async run(deps, ctx, args) {
      const current = await findAccount(deps, ctx.userId, args.account)
      await deps.deleteAccount(ctx.userId, current.id)
      return { ok: true, conta: current.name }
    },
  }),
  tool({
    name: 'criar_categoria',
    title: 'Criar categoria',
    description:
      'Cria categoria ou subcategoria (informe parent). Sem parent, type é obrigatório e despesa exige nature. ' +
      RETRY_HINT,
    write: true,
    schema: z.object({
      name: z.string().min(1).max(60),
      type: z.enum(['INCOME', 'EXPENSE']).optional(),
      parent: z.string().optional().describe('Chave ou nome da categoria pai.'),
      nature: nature.optional(),
      icon: z.string().optional(),
      colorKey: z.string().optional().describe('cat-1 a cat-10.'),
      clientRequestId: operationKey,
    }),
    async run(deps, ctx, args) {
      const { parent, clientRequestId: requestId, ...input } = args
      const parentId = parent ? (await findCategory(deps, ctx.userId, parent)).id : undefined
      const { value: created, tag } = await once(
        deps.runOnce,
        ctx.userId,
        'criar_categoria',
        requestId,
        () => deps.createCategory(ctx.userId, { ...input, parentId }),
      )
      return { ...tag, chave: created.key, nome: created.name, tipo: created.type }
    },
  }),
  tool({
    name: 'atualizar_categoria',
    title: 'Atualizar ou arquivar categoria',
    description:
      'Renomeia, muda natureza, ícone, cor ou posição (sortOrder) e arquiva (archived true) ou reativa (false). Categorias não são excluídas.',
    write: true,
    schema: z.object({
      category: z.string().min(1).describe('Chave ou nome da categoria.'),
      name: z.string().min(1).max(60).optional(),
      nature: nature.nullable().optional(),
      icon: z.string().optional(),
      colorKey: z.string().optional().describe('cat-1 a cat-10.'),
      archived: z.boolean().optional(),
      sortOrder: z.number().int().min(0).optional().describe('Posição na lista.'),
    }),
    async run(deps, ctx, args) {
      const { category, archived, ...rest } = args
      const patch: CategoryPatch = {
        ...rest,
        ...(archived !== undefined ? { isArchived: archived } : {}),
      }
      if (Object.keys(patch).length === 0) {
        throw new ToolError('Informe ao menos um campo para mudar.')
      }
      const found = await findCategory(deps, ctx.userId, category, { includeArchived: true })
      const updated = await deps.updateCategory(ctx.userId, found.id, patch)
      return { chave: updated.key, nome: updated.name, arquivada: updated.isArchived }
    },
  }),
  tool({
    name: 'criar_lancamento',
    title: 'Criar lançamento avulso',
    description:
      'Grava um gasto (expense), entrada (income), tarifa (fee), juros (interest) ou ajuste manual (adjustment, com sinal) em conta que não é cartão de crédito. Compras no cartão usam criar_compra_no_cartao; dinheiro entre contas próprias usa criar_transferencia. Com data futura, informe status PLANNED, senão o valor já entra no saldo atual. Um previsto correspondente é confirmado em vez de duplicado; em caso ambíguo a resposta traz previstosPossiveis e você decide com casar_lancamento_com_previsto.',
    write: true,
    schema: z.object({
      date: dateString,
      amountCents: signedCents
        .refine((value) => value !== 0, 'O valor não pode ser zero')
        .describe('Centavos, positivo (R$ 12,50 = 1250). Só adjustment aceita negativo.'),
      kind: z.enum(['expense', 'income', 'fee', 'interest', 'adjustment']),
      account: accountName,
      category: z.string().optional().describe('Chave ou nome da categoria.'),
      description: z.string().min(1).max(200),
      status,
      notes: z.string().max(2000).optional(),
      tags,
      postedDate: dateString.optional().describe('Data de lançamento no banco.'),
      merchantId: id.optional().describe('Id do estabelecimento.'),
      clientRequestId,
    }),
    async run(deps, ctx, args) {
      const account = await findAccount(deps, ctx.userId, args.account)
      if (account.type === 'CREDIT_CARD') throw new ToolError(CARD_TXN_MESSAGE)
      const categoryId = args.category
        ? (await findCategory(deps, ctx.userId, args.category)).id
        : null
      const { transaction, duplicate, match } = await deps.createTransaction(
        ctx.userId,
        {
          accountId: account.id,
          kind: TXN_KIND_BY_INPUT[args.kind],
          amount: args.amountCents,
          date: toNoonUtc(args.date),
          description: args.description,
          categoryId,
          status: args.status,
          notes: args.notes,
          ...(args.tags ? { tags: args.tags } : {}),
          ...(args.postedDate ? { postedDate: toNoonUtc(args.postedDate) } : {}),
          ...(args.merchantId ? { merchantId: args.merchantId } : {}),
          // Sem categoria espera na fila de revisão, como os importados; ajuste não tem categoria.
          review: categoryId || args.kind === 'adjustment' ? 'REVIEWED' : 'NEEDS_REVIEW',
        },
        args.clientRequestId,
      )
      return {
        id: transaction.id,
        data: toDay(transaction.date),
        valor: reais(transaction.amount),
        conta: account.name,
        situacao: transaction.status,
        jaExistia: duplicate,
        ...reservedTagWarning(args.tags),
        ...(match?.applied ? { confirmouPrevisto: true } : {}),
        ...(match?.status === 'AMBIGUOUS'
          ? {
              previstosPossiveis: match.candidates.map((c) => ({
                id: c.id,
                nome: c.name,
                data: c.date,
                valor: reais(c.amount),
              })),
            }
          : {}),
      }
    },
  }),
  tool({
    name: 'detalhar_lancamento',
    title: 'Detalhar um lançamento',
    description:
      'Tudo sobre um lançamento (id de listar_lancamentos): valor, datas, tipo, situação, estado de revisão, notas, tags, estabelecimento, fatura, série e vínculo de transferência. No estorno ou reembolso, papel e gastoOriginal; no reembolso, partes, valorLigado e faltaLigar; no gasto, estornos, situacaoDeEstorno, valorDevolvido e valorQueFicou.',
    write: false,
    schema: z.object({ id }),
    async run(deps, ctx, args) {
      const txn = await deps.getTransaction(ctx.userId, args.id)
      const [{ accounts }, categories, links] = await Promise.all([
        deps.listAccounts(ctx.userId),
        deps.listCategories(ctx.userId),
        deps.getRefundLinks(ctx.userId, args.id),
      ])
      return {
        ...(links.role ? { papel: links.role } : {}),
        ...(links.refundOf ? { gastoOriginal: expenseRef(links.refundOf) } : {}),
        ...(links.divisible && links.role === 'reembolso'
          ? partFields(links.parts, links.missingCents)
          : {}),
        ...refundedFields(txn.amount, links.refunds),
        id: txn.id,
        data: toDay(txn.date),
        dataDeLancamento: txn.postedDate ? toDay(txn.postedDate) : null,
        descricao: txn.description,
        valor: reais(txn.amount),
        tipo: txn.kind,
        situacao: txn.status,
        revisao: txn.review,
        origem: txn.source,
        contaId: txn.accountId,
        conta: accounts.find((account) => account.id === txn.accountId)?.name ?? null,
        categoriaId: txn.categoryId,
        categoria: categories.find((category) => category.id === txn.categoryId)?.name ?? null,
        estabelecimentoId: txn.merchantId,
        notas: txn.notes,
        tags: txn.tags,
        foraDoOrcamento: txn.excludeFromBudget,
        transferenciaId: txn.transferId,
        faturaId: txn.statementId,
        fatura: txn.statementKey,
        serieId: txn.seriesId,
        // No reembolso dividido, o gasto mais antigo; as demais partes vão em `partes`.
        estornoDeId: links.refundOf?.id ?? txn.refundOfId,
        // Nome antigo de `estornoDeId`, já publicado: não remover.
        estornoDe: links.refundOf?.id ?? txn.refundOfId,
        camposEditadosAMao: Object.keys(txn.userLocked ?? {}),
        criadoEm: txn.createdAt?.toISOString() ?? null,
        atualizadoEm: txn.updatedAt?.toISOString() ?? null,
      }
    },
  }),
  tool({
    name: 'mover_lancamento_de_conta',
    title: 'Mover lançamento de conta',
    description:
      'Troca a conta de um lançamento (id de listar_lancamentos). Não vale para cartão de crédito nem transferência.',
    write: true,
    schema: z.object({ id, account: accountName }),
    async run(deps, ctx, args) {
      const target = await findAccount(deps, ctx.userId, args.account)
      const txn = await deps.getTransaction(ctx.userId, args.id)
      const { accounts } = await deps.listAccounts(ctx.userId)
      const source = accounts.find((account) => account.id === txn.accountId)
      if (target.type === 'CREDIT_CARD' || source?.type === 'CREDIT_CARD') {
        throw new ToolError(
          'Lançamentos de cartão de crédito são tratados pelas ferramentas de cartão.',
        )
      }
      await deps.updateTransaction(ctx.userId, args.id, { accountId: target.id })
      return { ok: true, id: args.id, conta: target.name }
    },
  }),
  tool({
    name: 'criar_transferencia',
    title: 'Transferir entre contas próprias',
    description:
      'Move dinheiro entre duas contas do dono; não conta como gasto nem renda. Não serve para pagar fatura de cartão.',
    write: true,
    schema: z.object({
      fromAccount: accountName,
      toAccount: accountName,
      amountCents: cents.describe('Centavos, positivo.'),
      date: dateString,
      description: z.string().min(1).max(200).optional(),
      status,
      notes: z.string().max(2000).optional(),
      tags,
      clientRequestId,
    }),
    async run(deps, ctx, args) {
      const source = await findAccount(deps, ctx.userId, args.fromAccount)
      const destination = await findAccount(deps, ctx.userId, args.toAccount)
      if (source.type === 'CREDIT_CARD' || destination.type === 'CREDIT_CARD') {
        throw new ToolError(
          'Transferência não envolve cartão de crédito: para pagar fatura, use a ferramenta de pagamento de cartão.',
        )
      }
      const result = await deps.createTransfer(
        ctx.userId,
        {
          sourceAccountId: source.id,
          destinationAccountId: destination.id,
          amount: args.amountCents,
          date: toNoonUtc(args.date),
          description: args.description ?? `Transferência para ${destination.name}`,
          status: args.status,
          notes: args.notes,
          ...(args.tags ? { tags: args.tags } : {}),
        },
        args.clientRequestId,
      )
      return {
        ...reservedTagWarning(args.tags),
        idSaida: result.outgoingId,
        idEntrada: result.incomingId,
        valor: reais(args.amountCents),
        de: source.name,
        para: destination.name,
        jaExistia: result.duplicate,
      }
    },
  }),
  tool({
    name: 'listar_transferencias',
    title: 'Listar transferências',
    description:
      'Transferências entre contas próprias no período (elas não aparecem em listar_lancamentos).',
    write: false,
    schema: z.object({ from: dateString, to: dateString }),
    async run(deps, ctx, args) {
      const [txns, { accounts }] = await Promise.all([
        deps.listTransactions(ctx.userId, { from: toNoonUtc(args.from), to: toNoonUtc(args.to) }),
        deps.listAccounts(ctx.userId),
      ])
      const names = new Map(accounts.map((account) => [account.id, account.name]))
      const legs = txns.filter((txn) => txn.kind === 'TRANSFER')
      return {
        transferencias: legs
          .filter((txn) => txn.amount < 0)
          .map((out) => {
            const into = legs.find((txn) => txn.transferId === out.transferId && txn.amount > 0)
            return {
              id: out.id,
              data: toDay(out.date),
              valor: reais(-out.amount),
              de: names.get(out.accountId) ?? null,
              para: into ? (names.get(into.accountId) ?? null) : null,
              descricao: out.description,
              situacao: out.status,
            }
          }),
      }
    },
  }),
  tool({
    name: 'excluir_transferencia',
    title: 'Excluir transferência',
    description:
      'Apaga as duas pernas de uma transferência. Informe o id de qualquer uma (de criar_transferencia ou listar_transferencias).',
    write: true,
    destructive: true,
    schema: z.object({ id }),
    async run(deps, ctx, args) {
      const txn = await deps.getTransaction(ctx.userId, args.id)
      if (txn.kind !== 'TRANSFER') {
        throw new ToolError('Este lançamento não é uma transferência entre contas.')
      }
      await deps.deleteTransaction(ctx.userId, args.id)
      return { ok: true, id: args.id }
    },
  }),
  tool({
    name: 'consultar_saldo',
    title: 'Saldo de uma conta numa data',
    description:
      'Saldo efetivado da conta até a data (padrão: hoje), o mesmo que se compara com o banco. No cartão, negativo é dívida e inclui pendentes e previstos.',
    write: false,
    schema: z.object({ account: accountName, date: dateString.optional() }),
    async run(deps, ctx, args) {
      const account = await findAccount(deps, ctx.userId, args.account)
      const date = args.date ?? today()
      const result = await deps.getBalanceAsOf(ctx.userId, account.id, toNoonUtc(date))
      return {
        conta: account.name,
        data: date,
        saldo: reais(result.balance),
        pendenteOuPrevistoAteAData: reais(result.pendingUntilDate),
      }
    },
  }),
  tool({
    name: 'posicao_geral',
    title: 'Posição geral',
    description:
      'Posição de hoje: caixa, investimentos, dívida em cartões (saldo devido hoje; não é o limite usado, que soma faturas em aberto e parcelas futuras) e saldo de cada conta ativa, em reais.',
    write: false,
    schema: z.object({}),
    async run(deps, ctx) {
      const { accounts, totals } = await deps.listAccounts(ctx.userId)
      return {
        caixa: reais(totals.cash),
        investimentos: reais(totals.investments),
        dividaDeCartoes: reais(totals.cardDebt),
        contas: accounts.filter((account) => !account.isArchived).map(accountSummary),
      }
    },
  }),
  tool({
    name: 'conferir_saldo',
    title: 'Conferir saldo com o banco',
    description:
      'Informa o saldo real do banco numa data e grava um ajuste da diferença (repetir não duplica). Rode antes com dryRun true e confirme a diferença. Em cartão, dívida é negativa. Gravar a conferência TRAVA os lançamentos efetivados até a data (valor, data, conta e exclusão ficam bloqueados até desfazer_conferencia); categoria e descrição continuam editáveis.',
    write: true,
    schema: z.object({
      account: accountName,
      date: dateString,
      bankBalanceCents: signedCents.describe('Saldo real no banco, em centavos, com sinal.'),
      note: z.string().max(500).optional(),
      dryRun: z.boolean().optional().describe('true: só mostra a diferença, sem gravar.'),
    }),
    async run(deps, ctx, args) {
      const account = await findAccount(deps, ctx.userId, args.account)
      const result = await deps.reconcileAccount(ctx.userId, {
        accountId: account.id,
        asOfDate: toNoonUtc(args.date),
        bankBalance: args.bankBalanceCents,
        createAdjustment: !args.dryRun,
        note: args.note,
      })
      return {
        conta: account.name,
        data: args.date,
        previa: Boolean(args.dryRun),
        situacao: result.status,
        saldoAntes: reais(result.before),
        saldoDoBanco: reais(result.bankBalance),
        diferenca: reais(result.difference),
        ...('unchanged' in result ? { semMudanca: result.unchanged } : {}),
      }
    },
  }),
  tool({
    name: 'listar_conferencias',
    title: 'Conferências de saldo',
    description: 'Histórico de conferências de saldo de uma conta, da mais recente à mais antiga.',
    write: false,
    schema: z.object({ account: accountName }),
    async run(deps, ctx, args) {
      const account = await findAccount(deps, ctx.userId, args.account)
      const rows = await deps.listReconciliations(ctx.userId, account.id)
      return {
        conta: account.name,
        conferencias: rows.map((row) => ({
          data: toDay(row.asOfDate),
          saldoDoBanco: reais(row.bankBalance),
          diferenca: reais(row.difference),
          situacao: row.status,
          nota: row.note,
        })),
      }
    },
  }),
]
