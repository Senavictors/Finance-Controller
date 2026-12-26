/**
 * Tools de dívidas, renda, MEI, captura por texto e memória de estabelecimentos (ADR-025,
 * FC2-EX-02). Só validam, resolvem nomes para ids, chamam o use-case e formatam em reais.
 * A interpretação do texto é a mesma da tela de captura (`deriveView`).
 */
import { z } from 'zod'

import { deriveView, initialState, type Locks } from '@/components/capture/capture-state'
import type { RunOnce } from '@/server/modules/idempotency'
import type { CaptureService } from '@/server/modules/capture/application/capture-service'
import type { CaptureContext } from '@/server/modules/capture/application/get-capture-context'
import { CaptureError } from '@/server/modules/capture/domain/errors'
import { isCardsError } from '@/server/modules/cards'
import {
  LOAN_KINDS,
  isDebtError,
  type CreateLoanResult,
  type DebtDetail,
  type DebtObligation,
  type ListDebtsResult,
  type LoanRecord,
  type OverdraftCostEstimate,
  type RegisterInstallmentPaymentInput,
  type RegisterInstallmentPaymentResult,
  type SimulatePayoffInput,
  type SimulatePayoffResult,
  type UpdateLoanInput,
} from '@/server/modules/debts'
import type { NewLoanInput } from '@/server/modules/debts/domain/new-loan'
import { isIncomeError, type IncomeRuleRecord, type IncomeService } from '@/server/modules/income'
import { isLedgerError } from '@/server/modules/ledger'
import type { MerchantMemoryList } from '@/server/modules/merchants'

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

interface NamedRef {
  id: string
  name: string
  type: string
}

type UserFn<M extends keyof IncomeService> = IncomeService[M] extends (
  ctx: never,
  ...args: infer A
) => infer R
  ? (userId: string, ...args: A) => R
  : never

export interface DividasRendaDeps {
  runOnce: RunOnce
  listAccounts(userId: string): Promise<NamedRef[]>
  listCategories(userId: string): Promise<NamedRef[]>

  listLoans(userId: string): Promise<LoanRecord[]>
  listDebts(userId: string, options: { includeIdle: boolean }): Promise<ListDebtsResult>
  getDebtDetail(userId: string, loanId: string): Promise<DebtDetail>
  createLoan(userId: string, input: NewLoanInput): Promise<CreateLoanResult>
  updateLoan(userId: string, loanId: string, input: UpdateLoanInput): Promise<LoanRecord>
  archiveLoan(userId: string, loanId: string): Promise<LoanRecord>
  deleteLoan(userId: string, loanId: string): Promise<void>
  payInstallment(
    userId: string,
    input: RegisterInstallmentPaymentInput,
  ): Promise<RegisterInstallmentPaymentResult>
  simulatePayoff(
    userId: string,
    input: Omit<SimulatePayoffInput, 'now'>,
  ): Promise<SimulatePayoffResult>
  overdraftCost(userId: string, accountId: string, month: string): Promise<OverdraftCostEstimate>
  listObligations(userId: string, until: Date): Promise<DebtObligation[]>

  listIncomeRules: UserFn<'listIncomeRules'>
  createIncomeRule: UserFn<'createIncomeRule'>
  updateIncomeRule: UserFn<'updateIncomeRule'>
  archiveIncomeRule: UserFn<'archiveIncomeRule'>
  setAttendance: UserFn<'setAttendanceOverride'>
  projectIncome: UserFn<'projectIncome'>
  materializeIncome: UserFn<'materializeIncome'>
  materializeDas: UserFn<'materializeDas'>
  confirmIncome: UserFn<'confirmIncomeReceipt'>
  getMeiStatus: UserFn<'getMeiStatus'>
  getMeiProfile: UserFn<'getMeiProfile'>
  upsertMeiProfile: UserFn<'upsertMeiProfile'>

  getCaptureContext(userId: string): Promise<CaptureContext>
  previewDraft: CaptureService['previewDraft']
  createFromDraft: CaptureService['createFromDraft']
  undoCapture: CaptureService['undoCapture']
  listMerchantMemory(userId: string): Promise<MerchantMemoryList>
}

/** Erros de regra conhecidos viram `ToolError`; o resto sobe e o MCP responde genérico. */
function toToolError(error: unknown): unknown {
  if (
    isDebtError(error) ||
    isIncomeError(error) ||
    isLedgerError(error) ||
    isCardsError(error) ||
    error instanceof CaptureError
  ) {
    return new ToolError(error.message)
  }
  return error
}

function tool<S extends z.ZodType>(definition: {
  name: string
  title: string
  description: string
  write: boolean
  destructive?: boolean
  schema: S
  run(deps: DividasRendaDeps, ctx: ToolContext, args: z.infer<S>): Promise<unknown>
}): DomainTool<DividasRendaDeps> {
  return defineTool<DividasRendaDeps, S>({
    ...definition,
    async run(deps, ctx, args) {
      try {
        return await definition.run(deps, ctx, args)
      } catch (error) {
        throw toToolError(error)
      }
    },
  })
}

/** Acha por id ou por nome (sem diferenciar maiúsculas); nome repetido exige o id. */
function pick<T extends { id: string; name: string }>(items: T[], wanted: string, what: string): T {
  const byId = items.find((item) => item.id === wanted)
  if (byId) return byId
  const matches = items.filter((item) => norm(item.name) === norm(wanted))
  if (matches.length === 1) return matches[0]!
  if (matches.length > 1) {
    throw new ToolError(
      `Há mais de um(a) ${what} com o nome "${wanted}". Informe o id: ${matches.map((m) => m.id).join(', ')}.`,
    )
  }
  throw new ToolError(`${what} não encontrado(a): ${wanted}.`)
}

const accountOf = async (deps: DividasRendaDeps, userId: string, name: string) =>
  pick(await deps.listAccounts(userId), name, 'conta')

const categoryOf = async (deps: DividasRendaDeps, userId: string, name: string) =>
  pick(await deps.listCategories(userId), name, 'categoria')

const loanOf = async (deps: DividasRendaDeps, userId: string, ref: string) =>
  pick(await deps.listLoans(userId), ref, 'dívida')

const ruleOf = async (deps: DividasRendaDeps, userId: string, ref: string) =>
  pick(await deps.listIncomeRules(userId), ref, 'regra de renda')

const validDate = dateString.refine(
  (value) => {
    const date = toNoonUtc(value)
    return !Number.isNaN(date.getTime()) && toDay(date) === value
  },
  { message: 'Data inexistente' },
)
const cents = z.number().int().min(0).max(2_000_000_000)
const positiveCents = z.number().int().positive().max(2_000_000_000)
const ref = z.string().trim().min(1).max(120)
const loanRef = ref.describe('Nome (ou id) da dívida, de listar_dividas.')
const ruleRef = ref.describe('Nome (ou id) da regra, de listar_regras_de_renda.')
const accountName = ref.describe('Nome de uma conta existente.')
const fraction = z.number().min(0).max(1)
const day = (date: Date | null | undefined) => (date ? toDay(date) : null)
const money = (value: number | null | undefined) =>
  value === null || value === undefined ? null : reais(value)

const loanDto = (loan: LoanRecord) => ({
  id: loan.id,
  nome: loan.name,
  tipo: loan.kind,
  situacao: loan.status,
  credor: loan.lenderName,
  contratado: reais(loan.principalCents),
  saldoDevedor: reais(loan.outstandingCents),
  taxaMensal: loan.monthlyRate,
  parcelas: loan.installmentCount,
  valorDaParcela: money(loan.installmentAmountCents),
  primeiroVencimento: day(loan.firstDueDate),
  contaId: loan.accountId,
  categoriaId: loan.categoryId,
  notas: loan.notes,
  multaPorAtraso: loan.lateFeeRate,
  jurosDeMoraMensal: loan.lateInterestMonthlyRate,
  contratadoEm: day(loan.contractedAt),
})

/** Nomes da conta e da categoria do contrato (null se não houver ou estiver arquivada). */
async function loanNames(deps: DividasRendaDeps, userId: string) {
  const [accounts, categories] = await Promise.all([
    deps.listAccounts(userId),
    deps.listCategories(userId),
  ])
  return (loan: LoanRecord) => ({
    conta: accounts.find((item) => item.id === loan.accountId)?.name ?? null,
    categoria: categories.find((item) => item.id === loan.categoryId)?.name ?? null,
  })
}

const ruleDto = (rule: IncomeRuleRecord) => ({
  id: rule.id,
  nome: rule.name,
  base: reais(rule.baseCents),
  porDiaPresencial: reais(rule.perDayCents),
  diasDaSemana: rule.weekdays,
  diaDoPagamento: rule.payDay,
  ajusteDeDiaUtil: rule.paymentAdjust,
  competenciaDoAdicional: rule.additionalBasis,
  contaDestinoId: rule.destinationAccountId,
  folgasExtras: rule.extraDaysOff,
  presencasAjustadas: rule.attendanceOverrides,
  inicio: toDay(rule.startDate),
  fim: day(rule.endDate),
  ativa: rule.isActive,
})

const ruleFields = {
  name: z.string().trim().min(1).max(80),
  baseCents: cents.describe('Parte fixa mensal em centavos.'),
  perDayCents: cents.describe('Adicional por dia presencial, centavos (0 se não houver).'),
  weekdays: z
    .array(z.number().int().min(0).max(6))
    .max(7)
    .describe('Dias presenciais: 0=domingo ... 6=sábado.'),
  payDay: z.number().int().min(1).max(31).describe('Dia do pagamento no mês.'),
  paymentAdjust: z
    .enum(['NONE', 'NEXT_BUSINESS_DAY', 'PREVIOUS_BUSINESS_DAY'])
    .describe('Padrão NEXT_BUSINESS_DAY.'),
  additionalBasis: z.enum(['PREVIOUS_MONTH', 'SAME_MONTH']).describe('Padrão PREVIOUS_MONTH.'),
  account: accountName.describe('Conta que recebe.'),
  extraDaysOff: z.array(validDate).max(400).describe('Folgas extras, AAAA-MM-DD.'),
  startDate: validDate,
  endDate: validDate.nullable().describe('null: sem fim.'),
}

const debtTools: DomainTool<DividasRendaDeps>[] = [
  tool({
    name: 'listar_dividas',
    title: 'Dívidas e empréstimos',
    description:
      'Dívidas em aberto com saldo devedor, custo mensal de juros, próxima parcela, conta, categoria, notas, multa, mora, data de contratação e totais, da mais cara para a mais barata. Com loan, devolve o cronograma de parcelas daquele contrato (inclusive encerrado). Valores em reais; taxas em fração (0.02 = 2% a.m.).',
    write: false,
    schema: z.object({
      loan: loanRef.optional(),
      includeIdle: z.boolean().optional().describe('Inclui cheque especial/rotativo sem uso.'),
    }),
    async run(deps, ctx, args) {
      if (args.loan) {
        const found = await loanOf(deps, ctx.userId, args.loan)
        const detail = await deps.getDebtDetail(ctx.userId, found.id)
        const namesOf = await loanNames(deps, ctx.userId)
        return {
          divida: { ...loanDto(detail.loan), ...namesOf(detail.loan) },
          parcelas: detail.installments.map((item) => ({
            numero: item.number,
            vencimento: toDay(item.dueDate),
            valor: reais(item.amountCents),
            situacao: item.status,
            devidoHoje: reais(item.amountDueNow),
            pagaEm: day(item.paidAt),
            valorPago: money(item.paidAmountCents),
          })),
        }
      }
      const { debts, totals } = await deps.listDebts(ctx.userId, {
        includeIdle: args.includeIdle ?? false,
      })
      const [loans, namesOf] = await Promise.all([
        deps.listLoans(ctx.userId),
        loanNames(deps, ctx.userId),
      ])
      const contractOf = (id: string) => {
        const loan = loans.find((item) => item.id === id)
        if (!loan) return {}
        const { contaId, categoriaId, notas, multaPorAtraso, jurosDeMoraMensal, contratadoEm } =
          loanDto(loan)
        return {
          contaId,
          categoriaId,
          ...namesOf(loan),
          notas,
          multaPorAtraso,
          jurosDeMoraMensal,
          contratadoEm,
        }
      }
      return {
        totais: {
          saldoDevedor: reais(totals.totalOutstanding),
          jurosPorMes: reais(totals.totalMonthlyInterestCost),
          emAtraso: reais(totals.overdueAmount),
        },
        dividas: debts.map((debt) => ({
          ...contractOf(debt.id),
          id: debt.id,
          nome: debt.name,
          tipo: debt.kind,
          saldoDevedor: reais(debt.outstanding),
          taxaMensal: debt.monthlyRate,
          jurosPorMes: reais(debt.monthlyInterestCost),
          parcelasRestantes: debt.installmentsLeft,
          parcelasVencidas: debt.overdueCount,
          previsaoDeQuitacao: day(debt.payoffDate),
          proximaParcela: debt.nextInstallment
            ? {
                numero: debt.nextInstallment.number,
                vencimento: toDay(debt.nextInstallment.dueDate),
                valor: reais(debt.nextInstallment.amount),
                devidoHoje: reais(debt.nextInstallment.amountDueNow),
                situacao: debt.nextInstallment.status,
              }
            : null,
          premissas: debt.assumptions,
        })),
      }
    },
  }),
  tool({
    name: 'criar_emprestimo',
    title: 'Cadastrar dívida ou empréstimo',
    description:
      'Cadastra um contrato. Parcelados (CONSIGNADO, PERSONAL, CARD_REFINANCE, PIX_CREDIT): exigem principalCents, installmentCount, firstDueDate e monthlyRate ou installmentAmountCents. OVERDRAFT e CARD_REVOLVING: exigem account e monthlyRate. Não gera lançamento de entrada do dinheiro. Não informe documentos ou números de conta nos nomes. ' +
      RETRY_HINT,
    write: true,
    schema: z.object({
      kind: z.enum(LOAN_KINDS),
      name: z.string().trim().min(1).max(80),
      lenderName: z.string().trim().max(80).optional(),
      account: accountName
        .optional()
        .describe('Conta de débito, do cheque especial ou o cartão do rotativo.'),
      principalCents: positiveCents.optional().describe('Valor contratado em centavos.'),
      monthlyRate: z
        .number()
        .min(0)
        .max(0.3)
        .optional()
        .describe('Fração mensal: 0.0199 = 1,99% a.m.'),
      installmentCount: z.number().int().min(1).max(120).optional(),
      installmentAmountCents: positiveCents.optional().describe('Parcela do contrato, centavos.'),
      firstDueDate: validDate.optional(),
      contractedAt: validDate.optional(),
      alreadyPaidInstallments: z.number().int().min(0).max(120).optional(),
      lateFeeRate: fraction.optional().describe('Multa (fração). Padrão 0.02.'),
      lateInterestMonthlyRate: fraction.optional().describe('Mora mensal (fração). Padrão 0.01.'),
      category: ref.optional(),
      notes: z.string().trim().max(500).optional(),
      clientRequestId: operationKey,
    }),
    async run(deps, ctx, args) {
      const { account, category, firstDueDate, contractedAt, clientRequestId, ...rest } = args
      const input: NewLoanInput = {
        ...rest,
        ...(account ? { accountId: (await accountOf(deps, ctx.userId, account)).id } : {}),
        ...(category ? { categoryId: (await categoryOf(deps, ctx.userId, category)).id } : {}),
        ...(firstDueDate ? { firstDueDate: toNoonUtc(firstDueDate) } : {}),
        ...(contractedAt ? { contractedAt: toNoonUtc(contractedAt) } : {}),
      }
      const { value: result, tag } = await once(
        deps.runOnce,
        ctx.userId,
        'criar_emprestimo',
        clientRequestId,
        () => deps.createLoan(ctx.userId, input),
      )
      return { ...tag, divida: loanDto(result.loan), taxaInferidaDaParcela: result.rateInferred }
    },
  }),
  tool({
    name: 'atualizar_emprestimo',
    title: 'Corrigir uma dívida',
    description:
      'Corrige dados descritivos do contrato. Valor, número de parcelas e taxa de parcelados não mudam (exclua e recadastre). monthlyRate só vale para cheque especial e rotativo.',
    write: true,
    schema: z.object({
      loan: loanRef,
      name: z.string().trim().min(1).max(80).optional(),
      lenderName: z.string().trim().max(80).nullish(),
      account: accountName.nullish(),
      category: ref.nullish(),
      notes: z.string().trim().max(500).nullish(),
      monthlyRate: z.number().min(0).max(0.3).optional(),
      lateFeeRate: fraction.optional(),
      lateInterestMonthlyRate: fraction.optional(),
      status: z.enum(['ACTIVE', 'DEFAULTED']).optional(),
    }),
    async run(deps, ctx, args) {
      const { loan, account, category, ...patch } = args
      const found = await loanOf(deps, ctx.userId, loan)
      const input: UpdateLoanInput = { ...patch }
      if (account !== undefined) {
        input.accountId = account === null ? null : (await accountOf(deps, ctx.userId, account)).id
      }
      if (category !== undefined) {
        input.categoryId =
          category === null ? null : (await categoryOf(deps, ctx.userId, category)).id
      }
      return { divida: loanDto(await deps.updateLoan(ctx.userId, found.id, input)) }
    },
  }),
  tool({
    name: 'encerrar_ou_excluir_emprestimo',
    title: 'Encerrar ou excluir uma dívida',
    description:
      'action "encerrar": marca como quitada e preserva o histórico. action "excluir": apaga contrato e parcelas de forma definitiva (recusado se houver parcela paga). Use só a pedido do dono.',
    write: true,
    destructive: true,
    schema: z.object({ loan: loanRef, action: z.enum(['encerrar', 'excluir']) }),
    async run(deps, ctx, args) {
      const found = await loanOf(deps, ctx.userId, args.loan)
      if (args.action === 'encerrar') {
        return { divida: loanDto(await deps.archiveLoan(ctx.userId, found.id)) }
      }
      await deps.deleteLoan(ctx.userId, found.id)
      return { ok: true, excluida: found.name }
    },
  }),
  tool({
    name: 'pagar_parcela_de_emprestimo',
    title: 'Pagar parcela de empréstimo',
    description:
      'Registra o pagamento de uma parcela: cria a despesa (e multa/juros, se houver atraso) e marca a parcela como paga. Não importe o mesmo débito por extrato. Parcela já paga é recusada. ' +
      RETRY_HINT,
    write: true,
    schema: z.object({
      loan: loanRef,
      number: z.number().int().min(1).max(120).describe('Número da parcela.'),
      payDate: validDate,
      account: accountName.describe('Conta de onde saiu o dinheiro.'),
      amountPaidCents: positiveCents
        .optional()
        .describe('Total debitado; omitido = parcela mais encargos calculados.'),
      clientRequestId: operationKey,
    }),
    async run(deps, ctx, args) {
      const found = await loanOf(deps, ctx.userId, args.loan)
      const input: RegisterInstallmentPaymentInput = {
        loanId: found.id,
        number: args.number,
        payDate: toNoonUtc(args.payDate),
        accountId: (await accountOf(deps, ctx.userId, args.account)).id,
        ...(args.amountPaidCents ? { amountPaid: args.amountPaidCents } : {}),
      }
      const { value: result, tag } = await once(
        deps.runOnce,
        ctx.userId,
        'pagar_parcela_de_emprestimo',
        args.clientRequestId,
        () => deps.payInstallment(ctx.userId, input),
      )
      return {
        ...tag,
        parcela: result.number,
        pagaEm: toDay(result.paidAt),
        total: reais(result.paidAmountCents),
        encargos: reais(result.lateChargesCents),
        saldoDevedor: reais(result.outstandingCents),
        situacaoDaDivida: result.loanStatus,
        foraDeOrdem: result.outOfOrder,
        lancamentos: result.transactionIds,
        avisos: result.warnings,
      }
    },
  }),
  tool({
    name: 'simular_quitacao',
    title: 'Simular quitação antecipada',
    description:
      'Quanto prazo e juros se economizam pagando um extra por mês e/ou um valor à vista hoje. Só leitura; vale para dívidas parceladas.',
    write: false,
    schema: z.object({
      loan: loanRef,
      extraMonthlyCents: cents.optional(),
      lumpSumCents: cents.optional(),
    }),
    async run(deps, ctx, args) {
      const found = await loanOf(deps, ctx.userId, args.loan)
      const result = await deps.simulatePayoff(ctx.userId, {
        loanId: found.id,
        extraMonthlyPayment: args.extraMonthlyCents,
        lumpSum: args.lumpSumCents,
      })
      const scenario = (item: SimulatePayoffResult['baseline']) => ({
        meses: Number.isFinite(item.months) ? item.months : null,
        nuncaQuita: item.neverPaysOff,
        jurosTotais: item.neverPaysOff ? null : reais(item.totalInterest),
        totalPago: item.neverPaysOff ? null : reais(item.totalPaid),
        pagamentoMensal: reais(item.monthlyPayment),
        aVista: reais(item.lumpSum),
        quitacao: day(item.payoffDate),
      })
      return {
        saldoDevedor: reais(result.balance),
        hoje: scenario(result.baseline),
        cenario: scenario(result.scenario),
        mesesEconomizados: result.monthsSaved,
        jurosEconomizados: reais(result.interestSaved),
        premissas: result.assumptions,
      }
    },
  }),
  tool({
    name: 'custo_do_cheque_especial',
    title: 'Custo do cheque especial no mês',
    description:
      'Estimativa de quanto o cheque especial de uma conta custou no mês. Exige a dívida OVERDRAFT cadastrada para a conta. Só leitura.',
    write: false,
    schema: z.object({
      account: accountName,
      month: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .describe('AAAA-MM'),
    }),
    async run(deps, ctx, args) {
      const account = await accountOf(deps, ctx.userId, args.account)
      const result = await deps.overdraftCost(ctx.userId, account.id, args.month)
      return {
        mes: result.month,
        jurosEstimados: reais(result.costCents),
        diasNoPeriodo: result.days,
        diasNoNegativo: result.daysInOverdraft,
        picoDeUso: reais(result.maxUsed),
        usoMedio: reais(result.averageUsed),
        picoAcimaDoLimite: reais(result.maxExcess),
        taxaMensal: result.monthlyRate,
        limite: reais(result.overdraftLimit),
        estimativa: true,
        premissas: result.assumptions,
      }
    },
  }),
  tool({
    name: 'listar_obrigacoes_pendentes',
    title: 'Parcelas a vencer e vencidas',
    description:
      'Parcelas de dívidas ainda não pagas com vencimento até a data informada, com o valor corrigido até hoje. Só leitura.',
    write: false,
    schema: z.object({ until: validDate.describe('Último vencimento considerado.') }),
    async run(deps, ctx, args) {
      const items = await deps.listObligations(ctx.userId, toNoonUtc(args.until))
      return {
        total: reais(items.reduce((sum, item) => sum + item.amountDueNow, 0)),
        parcelas: items.map((item) => ({
          divida: item.loanName,
          numero: item.number,
          de: item.installmentCount,
          vencimento: toDay(item.dueDate),
          situacao: item.status,
          valor: reais(item.amount),
          encargos: reais(item.lateCharges.total),
          devidoHoje: reais(item.amountDueNow),
        })),
      }
    },
  }),
]

const incomeTools: DomainTool<DividasRendaDeps>[] = [
  tool({
    name: 'listar_regras_de_renda',
    title: 'Regras de renda',
    description: 'Regras de renda cadastradas (ativas e desativadas). Valores em reais.',
    write: false,
    schema: z.object({ activeOnly: z.boolean().optional() }),
    async run(deps, ctx, args) {
      const rules = await deps.listIncomeRules(ctx.userId, { activeOnly: args.activeOnly })
      return { regras: rules.map(ruleDto) }
    },
  }),
  tool({
    name: 'criar_regra_de_renda',
    title: 'Criar regra de renda',
    description:
      'Cria uma regra de renda recorrente (parte fixa mais adicional por dia presencial) e já gera os lançamentos previstos. ' +
      RETRY_HINT,
    write: true,
    schema: z.object({
      ...ruleFields,
      paymentAdjust: ruleFields.paymentAdjust.optional(),
      additionalBasis: ruleFields.additionalBasis.optional(),
      extraDaysOff: ruleFields.extraDaysOff.optional(),
      endDate: ruleFields.endDate.optional(),
      clientRequestId: operationKey,
    }),
    async run(deps, ctx, args) {
      const { account, startDate, endDate, clientRequestId, ...rest } = args
      const destinationAccountId = (await accountOf(deps, ctx.userId, account)).id
      const { value: result, tag } = await once(
        deps.runOnce,
        ctx.userId,
        'criar_regra_de_renda',
        clientRequestId,
        () =>
          deps.createIncomeRule(ctx.userId, {
            ...rest,
            destinationAccountId,
            startDate: toNoonUtc(startDate),
            endDate: endDate ? toNoonUtc(endDate) : null,
          }),
      )
      return {
        ...tag,
        regra: ruleDto(result.rule),
        previstos: result.planned,
        avisos: result.warnings,
      }
    },
  }),
  tool({
    name: 'atualizar_regra_de_renda',
    title: 'Atualizar regra de renda',
    description:
      'Altera campos de uma regra e recalcula os previstos futuros. Envie só o que muda. isActive true reativa.',
    write: true,
    schema: z
      .object(ruleFields)
      .partial()
      .extend({ rule: ruleRef, isActive: z.boolean().optional() }),
    async run(deps, ctx, args) {
      const { rule, account, startDate, endDate, ...rest } = args
      const found = await ruleOf(deps, ctx.userId, rule)
      const result = await deps.updateIncomeRule(ctx.userId, found.id, {
        ...rest,
        ...(account
          ? { destinationAccountId: (await accountOf(deps, ctx.userId, account)).id }
          : {}),
        ...(startDate ? { startDate: toNoonUtc(startDate) } : {}),
        ...(endDate !== undefined ? { endDate: endDate ? toNoonUtc(endDate) : null } : {}),
      })
      return { regra: ruleDto(result.rule), previstos: result.planned, avisos: result.warnings }
    },
  }),
  tool({
    name: 'excluir_regra_de_renda',
    title: 'Excluir regra de renda',
    description:
      'Desativa a regra e remove os previstos futuros dela. Recebimentos já confirmados continuam no histórico.',
    write: true,
    destructive: true,
    schema: z.object({ rule: ruleRef }),
    async run(deps, ctx, args) {
      const found = await ruleOf(deps, ctx.userId, args.rule)
      const result = await deps.archiveIncomeRule(ctx.userId, found.id)
      return { regra: ruleDto(result.rule), previstos: result.planned }
    },
  }),
  tool({
    name: 'registrar_presenca',
    title: 'Ajustar presença de um dia',
    description:
      'Marca se houve trabalho presencial numa data (true conta, false não conta, null volta ao padrão da regra) e recalcula os previstos.',
    write: true,
    schema: z.object({ rule: ruleRef, date: validDate, present: z.boolean().nullable() }),
    async run(deps, ctx, args) {
      const found = await ruleOf(deps, ctx.userId, args.rule)
      const result = await deps.setAttendance(ctx.userId, {
        ruleId: found.id,
        date: args.date,
        present: args.present,
      })
      return { regra: ruleDto(result.rule), previstos: result.planned }
    },
  }),
  tool({
    name: 'projecao_de_renda',
    title: 'Projeção de renda',
    description:
      'Renda prevista por pagamento no período, com o lançamento correspondente (id usado em confirmar_renda). Só leitura.',
    write: false,
    schema: z.object({ from: validDate, to: validDate }),
    async run(deps, ctx, args) {
      const result = await deps.projectIncome(ctx.userId, {
        from: toNoonUtc(args.from),
        to: toNoonUtc(args.to),
      })
      return {
        previsto: reais(result.expectedCents),
        aindaNaoRecebido: reais(result.pendingCents),
        pagamentos: result.events.map((event) => ({
          regra: event.ruleName,
          data: event.dateKey,
          base: reais(event.base),
          adicional: reais(event.additional),
          diasPresenciais: event.presentialDays,
          total: reais(event.total),
          lancamento: event.transaction
            ? {
                id: event.transaction.id,
                situacao: event.transaction.status,
                valor: reais(event.transaction.amount),
                data: toDay(event.transaction.date),
              }
            : null,
        })),
      }
    },
  }),
  tool({
    name: 'gerar_rendas_previstas',
    title: 'Gerar lançamentos previstos',
    description:
      'Gera os lançamentos previstos de renda (e do DAS, se houver perfil MEI) de hoje até a data (padrão: 90 dias). Idempotente.',
    write: true,
    schema: z.object({ until: validDate.optional() }),
    async run(deps, ctx, args) {
      const input = args.until ? { until: toNoonUtc(args.until) } : {}
      const income = await deps.materializeIncome(ctx.userId, input)
      const profile = await deps.getMeiProfile(ctx.userId)
      const das = profile ? await deps.materializeDas(ctx.userId, input) : null
      const summary = (item: {
        created: number
        updated: number
        unchanged: number
        skipped: number
        removed: number
        until: Date
      }) => ({
        criados: item.created,
        atualizados: item.updated,
        semMudanca: item.unchanged,
        preservados: item.skipped,
        removidos: item.removed,
        ate: toDay(item.until),
      })
      return { renda: summary(income), das: das ? summary(das) : null, avisos: income.warnings }
    },
  }),
  tool({
    name: 'confirmar_renda',
    title: 'Confirmar recebimento de renda',
    description:
      'Confirma que um previsto de renda foi recebido, com valor e data reais opcionais. O id vem de projecao_de_renda. Não crie outro lançamento para o mesmo recebimento.',
    write: true,
    schema: z.object({
      transactionId: z.string().min(1),
      receivedAmountCents: positiveCents.optional(),
      receivedDate: validDate.optional(),
    }),
    async run(deps, ctx, args) {
      const result = await deps.confirmIncome(ctx.userId, {
        transactionId: args.transactionId,
        receivedAmount: args.receivedAmountCents,
        ...(args.receivedDate ? { receivedDate: toNoonUtc(args.receivedDate) } : {}),
      })
      return {
        id: result.transaction.id,
        recebido: reais(result.transaction.amount),
        data: toDay(result.transaction.date),
        previsto: reais(result.planned.amount),
        diferenca: reais(result.differenceCents),
      }
    },
  }),
  tool({
    name: 'consultar_mei',
    title: 'Situação do MEI',
    description:
      'Faturamento no ano contra o teto, projeção de fim de ano e perfil do DAS. Informativo, não substitui contador.',
    write: false,
    schema: z.object({ year: z.number().int().min(2000).max(2100).optional() }),
    async run(deps, ctx, args) {
      const status = await deps.getMeiStatus(ctx.userId, { year: args.year })
      const profile = await deps.getMeiProfile(ctx.userId)
      return {
        ano: status.year,
        faturado: reais(status.accumulated),
        teto: reais(status.ceiling),
        tetoAnual: reais(status.annualCeilingCents),
        restante: reais(status.remaining),
        percentual: status.pct,
        nivel: status.level,
        mensagem: status.message,
        porMes: status.byMonth.map(reais),
        projecao: {
          totalProjetado: reais(status.projection.projectedTotal),
          mediaMensal: reais(status.projection.monthlyAverage),
          vaiPassarDoTeto: status.projection.willExceed,
          mesEmQuePassa: status.projection.exceedMonth,
          porMes: status.projection.projectedByMonth.map(reais),
        },
        das: profile
          ? {
              valor: reais(profile.dasAmountCents),
              diaDeVencimento: profile.dasDueDay,
              contaPagadoraId: profile.dasAccountId,
              contaDeFaturamentoId: profile.businessAccountId,
              aberturaDoMei: day(profile.openedAt),
            }
          : null,
      }
    },
  }),
  tool({
    name: 'atualizar_perfil_mei',
    title: 'Configurar o MEI',
    description:
      'Cria ou altera o perfil do MEI (DAS, teto, contas). Só os campos enviados mudam. Na criação, dasAmountCents é obrigatório.',
    write: true,
    schema: z.object({
      openedAt: validDate.nullable().optional(),
      annualCeilingCents: positiveCents.optional(),
      dasAmountCents: cents.optional(),
      dasDueDay: z.number().int().min(1).max(31).optional(),
      dasAccount: accountName.nullable().optional().describe('Conta que paga o DAS.'),
      businessAccount: accountName.nullable().optional().describe('Conta do faturamento.'),
    }),
    async run(deps, ctx, args) {
      const current = await deps.getMeiProfile(ctx.userId)
      const dasAmountCents = args.dasAmountCents ?? current?.dasAmountCents
      if (dasAmountCents === undefined) {
        throw new ToolError('Informe dasAmountCents para criar o perfil do MEI.')
      }
      const idOf = async (name: string | null | undefined, kept: string | null | undefined) => {
        if (name === undefined) return kept ?? null
        return name === null ? null : (await accountOf(deps, ctx.userId, name)).id
      }
      // O use-case grava o perfil inteiro: campos omitidos mantêm o valor atual.
      const result = await deps.upsertMeiProfile(ctx.userId, {
        openedAt:
          args.openedAt === undefined
            ? (current?.openedAt ?? null)
            : args.openedAt
              ? toNoonUtc(args.openedAt)
              : null,
        annualCeilingCents: args.annualCeilingCents ?? current?.annualCeilingCents,
        dasAmountCents,
        dasDueDay: args.dasDueDay ?? current?.dasDueDay,
        dasAccountId: await idOf(args.dasAccount, current?.dasAccountId),
        businessAccountId: await idOf(args.businessAccount, current?.businessAccountId),
      })
      return {
        ok: true,
        das: reais(result.profile.dasAmountCents),
        teto: reais(result.profile.annualCeilingCents),
        previstosDoDas: result.das,
        avisos: result.warnings,
      }
    },
  }),
]

const captureTools: DomainTool<DividasRendaDeps>[] = [
  tool({
    name: 'lancar_por_texto',
    title: 'Lançar a partir de um texto',
    description:
      'Interpreta uma frase curta (ex.: "sintetico-mercado 23,90 ontem nubank") como a captura do app: valor, data, conta, parcelas e categoria pelo histórico. Use dryRun true para conferir. Para gravar, envie clientRequestId (UUID novo por lançamento; repetir o mesmo não duplica).',
    write: true,
    schema: z.object({
      text: z.string().trim().min(1).max(500),
      dryRun: z.boolean().optional(),
      clientRequestId: z.uuid().optional().describe('Obrigatório para gravar.'),
      account: accountName.optional().describe('Força a conta.'),
      category: ref.optional().describe('Força a categoria.'),
      date: validDate.optional().describe('Força a data.'),
    }),
    async run(deps, ctx, args) {
      if (!args.dryRun && !args.clientRequestId) {
        throw new ToolError('Envie clientRequestId (um UUID) para gravar, ou use dryRun true.')
      }
      const [context, memory] = await Promise.all([
        deps.getCaptureContext(ctx.userId),
        deps.listMerchantMemory(ctx.userId),
      ])
      const locks: Locks = {}
      if (args.account) locks.accountId = pick(context.accounts, args.account, 'conta').id
      if (args.category) locks.categoryId = pick(context.categories, args.category, 'categoria').id
      if (args.date) locks.date = args.date
      const view = deriveView(
        { ...initialState, text: args.text, locks },
        context,
        memory.merchants,
      )
      if (locks.categoryId && view.categoryId !== locks.categoryId) {
        throw new ToolError('A categoria informada não serve para este tipo de lançamento.')
      }
      const nameOf = (items: Array<{ id: string; name: string }>, id: string | null) =>
        items.find((item) => item.id === id)?.name ?? null
      const interpretation = {
        tipo: view.typeChoice,
        valor: money(view.amountCents),
        descricao: view.description,
        conta: nameOf(context.accounts, view.accountId),
        contaDestino: nameOf(context.accounts, view.toAccountId),
        categoria: nameOf(context.categories, view.categoryId),
        data: view.date,
        parcelas: view.installments,
        motivos: view.reasons,
        avisos: view.warnings,
        faltando: view.missing,
      }
      const { body } = view
      if (args.dryRun) {
        if (!body) return { gravado: false, podeGravar: false, interpretacao: interpretation }
        const preview = await deps.previewDraft(ctx.userId, {
          kind: body.kind,
          isRefund: body.isRefund,
          amountCents: body.amountCents,
          installments: body.installments,
          accountId: body.accountId,
          toAccountId: body.toAccountId,
          categoryId: body.categoryId,
          date: toNoonUtc(body.date),
        })
        return {
          gravado: false,
          podeGravar: !preview.cardNotConfigured,
          interpretacao: interpretation,
          situacao: preview.status,
          fatura: preview.statement
            ? { vencimento: preview.statement.dueDate, fechamento: preview.statement.closingDate }
            : null,
          cronograma: preview.schedule.map((item) => ({
            parcela: item.n,
            valor: reais(item.amountCents),
            vencimento: item.dueDate,
          })),
        }
      }
      if (!body) {
        const why = [
          view.missing.length > 0 ? `faltando: ${view.missing.join(', ')}` : '',
          view.cardNotConfigured ? 'cartão sem limite ou dias de fatura configurados' : '',
          ...view.warnings,
        ].filter(Boolean)
        throw new ToolError(`Não foi possível lançar (${why.join('; ')}).`)
      }
      const result = await deps.createFromDraft(ctx.userId, {
        ...body,
        clientRequestId: args.clientRequestId!,
        date: toNoonUtc(body.date),
      })
      if (result.duplicate) {
        return {
          gravado: false,
          duplicado: true,
          aviso: 'Este clientRequestId já tinha sido gravado; nada novo foi criado.',
          lancamentos: result.transactionIds,
        }
      }
      return {
        gravado: true,
        duplicado: false,
        interpretacao: interpretation,
        situacao: result.status,
        lancamentos: result.transactionIds,
        fatura: result.statement ? { vencimento: result.statement.dueDate } : null,
        desfazerCom: result.undoToken,
      }
    },
  }),
  tool({
    name: 'desfazer_lancamento_por_texto',
    title: 'Desfazer lançamento por texto',
    description:
      'Apaga o que lancar_por_texto acabou de gravar. Vale por 10 minutos e antes de qualquer edição; depois use excluir_lancamento.',
    write: true,
    destructive: true,
    schema: z.object({ clientRequestId: z.uuid().describe('O mesmo usado para gravar.') }),
    async run(deps, ctx, args) {
      const result = await deps.undoCapture(ctx.userId, args.clientRequestId)
      return { ok: true, apagados: result.transactionIds }
    },
  }),
  tool({
    name: 'listar_memoria_de_estabelecimentos',
    title: 'Memória de estabelecimentos',
    description:
      'O que o app aprendeu sobre cada estabelecimento: categoria padrão e conta mais usada. Só leitura.',
    write: false,
    schema: z.object({
      search: z.string().optional().describe('Trecho do nome.'),
      limit: z.number().int().min(1).max(300).optional().describe('Padrão 50.'),
    }),
    async run(deps, ctx, args) {
      const [memory, accounts, categories] = await Promise.all([
        deps.listMerchantMemory(ctx.userId),
        deps.listAccounts(ctx.userId),
        deps.listCategories(ctx.userId),
      ])
      const nameOf = (items: NamedRef[], id: string | null) =>
        items.find((item) => item.id === id)?.name ?? null
      const search = args.search ? norm(args.search) : null
      const matches = memory.merchants.filter((item) => !search || norm(item.name).includes(search))
      return {
        total: matches.length,
        estabelecimentos: matches.slice(0, args.limit ?? 50).map((item) => ({
          nome: item.name,
          categoriaPadrao: nameOf(categories, item.defaultCategoryId),
          categoriasRecentes: item.recentCategoryIds.map((id) => nameOf(categories, id)),
          contas: item.accountUsage.map((usage) => ({
            conta: nameOf(accounts, usage.accountId),
            usos: usage.count,
            ultimoUso: usage.lastUsedAt,
          })),
        })),
      }
    },
  }),
]

export const DIVIDAS_RENDA_TOOLS: DomainTool<DividasRendaDeps>[] = [
  ...debtTools,
  ...incomeTools,
  ...captureTools,
]
