/**
 * Seed sintético do ambiente de testadores (FC2-EX-25). Só é chamado por `db.ts`, depois de
 * `loadTestersEnv()`: por isso todo módulo que toca o banco é importado sob demanda. Grava pelos
 * serviços do app (RN-04), nunca direto nas tabelas financeiras.
 */
import { hashPassword } from '../../src/server/auth/password'
import { createOwner, type OwnerRepository } from '../../src/server/auth/owner'
import { getStatementCycle } from '../../src/server/modules/cards/domain/statement-cycle'
import { assertTestersEnv } from './env-guard'
import {
  ACCOUNTS,
  HISTORY_MONTHS,
  LONG_CATEGORY,
  addDays,
  buildEntries,
  isoDay,
  monthDay,
} from './seed-data'

const SOURCE = 'ambiente-testadores'
const SCOPE = 'testers-seed'

function todayNoonUtc(): Date {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
  return new Date(`${day}T12:00:00.000Z`)
}

/** Dia de fechamento/vencimento sempre entre 1 e 28. */
const billingDay = (day: number) => ((((day - 1) % 28) + 28) % 28) + 1

async function ensureOwner(): Promise<string> {
  const { prisma } = await import('../../src/server/db')
  const { ensureDefaultCategories } =
    await import('../../src/server/modules/categories/application/ensure-default-categories')
  const { createPrismaCategoryRepository } =
    await import('../../src/server/modules/categories/infra/prisma-category-repository')

  const email = process.env.FC_TESTER_EMAIL?.trim().toLowerCase() ?? ''
  const password = process.env.FC_TESTER_PASSWORD ?? ''
  const categories = createPrismaCategoryRepository(prisma)
  const existing = await prisma.user.findFirst({ select: { id: true, email: true } })

  if (!existing) {
    const repo: OwnerRepository = {
      countUsers: () => prisma.user.count(),
      createUserWithSettings: ({ email, name, passwordHash }) =>
        prisma.user.create({
          data: { email, name, password: passwordHash, settings: { create: {} } },
          select: { id: true },
        }),
      findOnlyUser: () => prisma.user.findFirst({ select: { id: true, email: true } }),
      replacePasswordAndRevokeAccess: async () => {
        throw new Error('O seed não troca senha.')
      },
    }
    const result = await createOwner(
      { repo, hashPassword },
      { email, name: process.env.FC_TESTER_NAME ?? '', password, confirmation: password },
    )
    if (!result.ok) throw new Error(`Dono de teste não criado: ${result.errors.join(' ')}`)
  } else if (existing.email !== email) {
    throw new Error('O banco de testadores tem um dono diferente de FC_TESTER_EMAIL.')
  }

  const owner = await prisma.user.findFirstOrThrow({ select: { id: true } })
  await ensureDefaultCategories(owner.id, { categories })
  return owner.id
}

async function ensureAccounts(userId: string, today: Date) {
  const { getAccountsService } = await import('../../src/server/modules/accounts/service')
  const service = getAccountsService()
  const list = async () => (await service.listAccounts(userId, { includeArchived: true })).accounts

  const d = today.getUTCDate()
  const card = billingDay(d - 5)
  const travel = billingDay(d - 20)
  const openingDate = monthDay(today, -HISTORY_MONTHS, 1)
  const wanted = [
    {
      name: ACCOUNTS.checking,
      type: 'CHECKING' as const,
      openingBalance: 650_000,
      overdraftLimit: 100_000,
    },
    { name: ACCOUNTS.wallet, type: 'WALLET' as const, openingBalance: 120_000 },
    { name: ACCOUNTS.savings, type: 'SAVINGS' as const, openingBalance: 24_850_000 },
    { name: ACCOUNTS.business, type: 'BUSINESS' as const, openingBalance: 300_000 },
    {
      name: ACCOUNTS.card,
      type: 'CREDIT_CARD' as const,
      creditLimit: 1_500_000,
      closingDay: card,
      dueDay: billingDay(card + 10),
    },
    {
      name: ACCOUNTS.travelCard,
      type: 'CREDIT_CARD' as const,
      creditLimit: 800_000,
      closingDay: travel,
      dueDay: billingDay(travel + 10),
    },
  ]

  const have = new Set((await list()).map((account) => account.name))
  for (const account of wanted) {
    if (!have.has(account.name)) {
      await service.createAccount(userId, { ...account, openingDate })
    }
  }
  const byName = new Map((await list()).map((account) => [account.name, account]))
  return (name: string) => {
    const found = byName.get(name)
    if (!found) throw new Error(`Conta sintética ausente: ${name}`)
    return found
  }
}

export async function seedTesters(): Promise<void> {
  // Segunda barreira, para o caso de alguém importar este arquivo sem o carregador.
  assertTestersEnv(process.env.DATABASE_URL, process.env.DIRECT_URL)

  const { prisma } = await import('../../src/server/db')
  const { runImportEntries } = await import('../../src/server/modules/imports/service')
  const { getCardsService } = await import('../../src/server/modules/cards/service')
  const { getLedgerService } = await import('../../src/server/modules/ledger/service')
  const { createRunOnce } = await import('../../src/server/modules/idempotency')
  const { createPrismaIdempotencyRepository } =
    await import('../../src/server/modules/idempotency/infra/prisma-idempotency-repository')
  const { createPrismaCategoryRepository } =
    await import('../../src/server/modules/categories/infra/prisma-category-repository')

  const today = todayNoonUtc()
  const todayIso = isoDay(today)
  const userId = await ensureOwner()
  const ctx = { userId }
  const account = await ensureAccounts(userId, today)
  const runOnce = createRunOnce(createPrismaIdempotencyRepository(prisma))

  // ---- lançamentos (lote normalizado, ADR-033) ------------------------------------------
  const cardNames: string[] = [ACCOUNTS.card, ACCOUNTS.travelCard]
  const entries = buildEntries(today).map((entry) => {
    if (!cardNames.includes(entry.account)) return entry
    // Em fatura aberta o lançamento de cartão fica pendente; fechada, efetivado.
    const { closingDay, dueDay } = account(entry.account)
    const { closingDate } = getStatementCycle({
      purchaseDate: new Date(`${entry.date}T12:00:00.000Z`),
      closingDay: closingDay!,
      dueDay: dueDay!,
    })
    return { ...entry, status: closingDate < today ? 'CLEARED' : ('PENDING' as const) } as const
  })
  const imported = await runImportEntries(userId, {
    source: SOURCE,
    categories: [{ name: LONG_CATEGORY, type: 'EXPENSE', parent: 'compras' }],
    entries,
  })
  if (imported.issues.length > 0 || imported.unknownCategories.length > 0) {
    throw new Error(
      `Importação sintética com problemas: ${[
        ...imported.issues.map((issue) => `${issue.externalId}: ${issue.message}`),
        ...imported.unknownCategories.map((name) => `categoria desconhecida: ${name}`),
      ].join('; ')}`,
    )
  }

  const categories = await createPrismaCategoryRepository(prisma).listByUser(userId)
  const categoryId = (key: string) => {
    const found = categories.find((category) => category.key === key)
    if (!found) throw new Error(`Categoria padrão ausente: ${key}`)
    return found.id
  }

  // ---- compras parceladas ----------------------------------------------------------------
  const cards = getCardsService()
  const purchases = [
    ['notebook', ACCOUNTS.card, 'Notebook de Exemplo', 359_990, 10, -2, 'eletronicos'],
    ['viagem', ACCOUNTS.travelCard, 'Passagem Sintética', 186_000, 6, -1, 'viagens-passagens'],
  ] as const
  for (const [key, name, description, amount, installmentCount, offset, category] of purchases) {
    await runOnce(userId, SCOPE, `parcelada:${key}`, async () => {
      const { purchase } = await cards.createCardPurchase(ctx, {
        accountId: account(name).id,
        amount,
        installmentCount,
        date: monthDay(today, offset, 10),
        description,
        categoryId: categoryId(category),
      })
      return purchase.id
    })
  }

  // ---- faturas: paga as vencidas; a última fechada ainda por vencer fica em aberto --------
  for (const name of cardNames) {
    for (const statement of await cards.listStatements(ctx, account(name).id)) {
      if (statement.open <= 0 || statement.closingDate >= today || statement.dueDate > today) {
        continue
      }
      await cards.payStatement(ctx, {
        statementId: statement.id,
        sourceAccountId: account(ACCOUNTS.checking).id,
        amount: statement.open,
        date: statement.dueDate,
      })
    }
  }

  // ---- transferências para a reserva -----------------------------------------------------
  for (let offset = -HISTORY_MONTHS; offset <= 0; offset += 1) {
    const date = monthDay(today, offset, 7)
    if (date > today) continue
    await runOnce(userId, SCOPE, `aporte:${isoDay(date).slice(0, 7)}`, async () => {
      const { transferId } = await getLedgerService().createTransfer(ctx, {
        sourceAccountId: account(ACCOUNTS.checking).id,
        destinationAccountId: account(ACCOUNTS.savings).id,
        amount: 60_000,
        date,
        description: 'Aporte sintético para a reserva',
        status: 'CLEARED',
      })
      return transferId
    })
  }

  // ---- dívidas ---------------------------------------------------------------------------
  const { createLoan, listDebts } = await import('../../src/server/modules/debts')
  const { getDebtsDeps } = await import('../../src/server/modules/debts/infra/default-deps')
  const debtsDeps = getDebtsDeps()
  const loanIds = async () =>
    new Map(
      (await listDebts(userId, { includeIdle: true, now: new Date() }, debtsDeps)).debts.map(
        (debt) => [debt.name, debt.id],
      ),
    )
  const loans = [
    ['Empréstimo Pessoal Exemplo', 'PERSONAL', 1_800_000, 0.0199, 36, -8],
    ['Crédito Sintético Parcelado', 'PIX_CREDIT', 240_000, 0.0349, 12, -3],
  ] as const
  let haveLoans = await loanIds()
  for (const [name, kind, principalCents, monthlyRate, installmentCount, first] of loans) {
    if (haveLoans.has(name)) continue
    const dueDates = Array.from({ length: installmentCount }, (_, i) =>
      monthDay(today, first + i, 15),
    )
    await createLoan(
      userId,
      {
        kind,
        name,
        lenderName: 'Credor Exemplo',
        accountId: account(ACCOUNTS.checking).id,
        principalCents,
        monthlyRate,
        installmentCount,
        firstDueDate: dueDates[0],
        alreadyPaidInstallments: dueDates.filter((due) => due < today).length,
      },
      debtsDeps,
    )
  }
  haveLoans = await loanIds()

  // ---- metas -----------------------------------------------------------------------------
  const { addContribution, createGoal, listGoals } = await import('../../src/server/modules/goals')
  const { getGoalsDeps } = await import('../../src/server/modules/goals/infra/default-deps')
  const goalsDeps = getGoalsDeps()
  const goals = [
    {
      kind: 'RESERVE' as const,
      name: 'Reserva de emergência sintética',
      targetCents: 3_000_000,
      accountId: account(ACCOUNTS.savings).id,
      saved: 1_240_000,
    },
    {
      kind: 'PRIORITY' as const,
      name: 'Equipamento de exemplo',
      targetCents: 600_000,
      saved: 150_000,
    },
    {
      kind: 'WISH' as const,
      name: 'Desejo sintético com um nome muito comprido para testar o cartão',
      targetCents: 12_500_000,
      saved: 320_000,
    },
    {
      kind: 'DEBT_PAYOFF' as const,
      name: 'Quitar o empréstimo de exemplo',
      loanId: haveLoans.get(loans[0][0]),
      saved: 0,
    },
  ]
  const haveGoals = new Set((await listGoals(userId, {}, goalsDeps)).goals.map((goal) => goal.name))
  for (const { saved, ...goal } of goals) {
    if (haveGoals.has(goal.name)) continue
    const created = await createGoal(userId, goal, goalsDeps)
    if (saved > 0) await addContribution(userId, created.id, { amountCents: saved }, goalsDeps)
  }

  // ---- recorrências ----------------------------------------------------------------------
  const { createSeries, listSeries } = await import('../../src/server/modules/recurring')
  const { getRecurringDeps } = await import('../../src/server/modules/recurring/infra/default-deps')
  const recurringDeps = getRecurringDeps()
  const tomorrow = isoDay(addDays(today, 1))
  const overdue = addDays(today, -4)
  const series = [
    // Começam amanhã: o que já passou está no histórico importado.
    ['Salário Sintético', 'INCOME', 'checking', 'salario-clt', 950_000, 6, tomorrow],
    ['Aluguel Sintético', 'BILL', 'checking', 'aluguel-financiamento', 220_000, 8, tomorrow],
    ['Condomínio Exemplo', 'BILL', 'checking', 'condominio', 48_000, 9, tomorrow],
    ['Energia Exemplo', 'BILL', 'checking', 'energia', 19_000, 12, tomorrow],
    ['Internet Exemplo', 'BILL', 'checking', 'internet-telefone', 12_990, 15, tomorrow],
    ['Streaming Exemplo', 'SUBSCRIPTION', 'card', 'streaming', 5_590, 17, tomorrow],
    ['Academia Exemplo', 'SUBSCRIPTION', 'card', 'terapia-bem-estar', 9_990, 2, tomorrow],
    // Sem lançamento real: aparece atrasada.
    [
      'Mensalidade de curso sintético em atraso',
      'BILL',
      'checking',
      'mensalidade-curso',
      34_900,
      overdue.getUTCDate(),
      isoDay(overdue),
    ],
  ] as const
  const haveSeries = new Set(
    (await listSeries(userId, { today: todayIso }, recurringDeps)).map((item) => item.name),
  )
  for (const [name, kind, accountKey, category, amount, dayOfMonth, dtstart] of series) {
    if (haveSeries.has(name)) continue
    await createSeries(
      userId,
      {
        kind,
        name,
        accountId: account(ACCOUNTS[accountKey]).id,
        categoryId: categoryId(category),
        amount,
        dayOfMonth,
        dtstart,
      },
      recurringDeps,
    )
  }

  // ---- renda prevista --------------------------------------------------------------------
  const { getIncomeService } = await import('../../src/server/modules/income/infra/income-service')
  const income = getIncomeService()
  if ((await income.listIncomeRules(ctx)).length === 0) {
    await income.createIncomeRule(ctx, {
      name: 'Renda Sintética PJ',
      baseCents: 250_000,
      perDayCents: 8_000,
      weekdays: [2, 4],
      payDay: 5,
      destinationAccountId: account(ACCOUNTS.business).id,
      startDate: today,
    })
  }

  // ---- orçamento -------------------------------------------------------------------------
  const { getBudgetCycle, upsertBudgetCycle, upsertBudgetLine } =
    await import('../../src/server/modules/budget')
  const { getBudgetDeps } = await import('../../src/server/modules/budget/infra/default-deps')
  const budgetDeps = getBudgetDeps()
  await upsertBudgetCycle(
    userId,
    { today: todayIso, flexCents: 1_200_000, cushionCents: 50_000, expectedIncomeCents: 1_260_000 },
    budgetDeps,
  )
  const lines = [
    ['FIXED', 'Aluguel', 'aluguel-financiamento', 220_000],
    ['FIXED', 'Condomínio', 'condominio', 48_000],
    ['NON_MONTHLY', 'IPVA e licenciamento (anual)', 'ipva-licenciamento', 240_000],
    ['FLEX', 'Mercado', 'supermercado', 90_000],
    ['FLEX', 'Restaurantes', 'restaurantes', 40_000],
    ['FLEX', 'Transporte por aplicativo', 'app-taxi', 30_000],
    // Teto do cartão de transporte da Hoje (FC2-EX-37): a linha da categoria mãe.
    ['FLEX', 'Transporte', 'transporte', 100_000],
    // Limites separados (FC2-EX-38): Restaurantes fica dentro deste, como app-taxi em Transporte.
    ['FLEX', 'Comida fora', 'alimentacao-fora', 90_000],
  ] as const
  for (const [bucket, label, category, plannedCents] of lines) {
    const current = await getBudgetCycle(userId, { today: todayIso }, budgetDeps)
    if (current.lines.some((line) => line.label === label)) continue
    await upsertBudgetLine(
      userId,
      { today: todayIso, bucket, label, plannedCents, categoryId: categoryId(category) },
      budgetDeps,
    )
  }

  console.log(
    `Seed sintético concluído: ${imported.total} lançamentos no lote, ` +
      `${imported.imported} novos, ${imported.duplicates} já existentes.`,
  )
}
