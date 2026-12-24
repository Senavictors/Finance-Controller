/** Liga as tools de dívidas, renda e captura aos serviços reais (abre conexão ao importar). */
import { todayInBusinessZone } from '@/lib/period'
import { prisma } from '@/server/db'
import { createRunOnce } from '@/server/modules/idempotency'
import { createPrismaIdempotencyRepository } from '@/server/modules/idempotency/infra/prisma-idempotency-repository'
import { getAccountsService } from '@/server/modules/accounts/service'
import { getCaptureService } from '@/server/modules/capture/service'
import { createPrismaCategoryRepository } from '@/server/modules/categories'
import {
  archiveLoan,
  createLoan,
  deleteLoan,
  estimateOverdraftCost,
  getDebtDetail,
  listDebts,
  listPendingDebtObligations,
  registerInstallmentPayment,
  simulatePayoff,
  updateLoan,
} from '@/server/modules/debts'
import { getDebtsDeps } from '@/server/modules/debts/infra/default-deps'
import { getIncomeService } from '@/server/modules/income/infra/income-service'
import { getMerchantsService } from '@/server/modules/merchants/service'

import type { DividasRendaDeps } from './dividas-renda'

let deps: DividasRendaDeps | undefined

export function getDividasRendaDeps(): DividasRendaDeps {
  if (deps) return deps
  const categories = createPrismaCategoryRepository(prisma)
  const debts = getDebtsDeps()
  const income = getIncomeService()
  const capture = getCaptureService()
  deps = {
    runOnce: createRunOnce(createPrismaIdempotencyRepository(prisma)),
    async listAccounts(userId) {
      const { accounts } = await getAccountsService().listAccounts(userId)
      return accounts.map(({ id, name, type }) => ({ id, name, type }))
    },
    async listCategories(userId) {
      const rows = await categories.listByUser(userId)
      return rows.filter((row) => !row.isArchived).map(({ id, name, type }) => ({ id, name, type }))
    },

    listLoans: (userId) => debts.loans.listLoans(userId),
    listDebts: (userId, options) => listDebts(userId, { ...options, now: new Date() }, debts),
    getDebtDetail: (userId, loanId) => getDebtDetail(userId, loanId, { now: new Date() }, debts),
    createLoan: (userId, input) => createLoan(userId, input, debts),
    updateLoan: (userId, loanId, input) => updateLoan(userId, loanId, input, debts),
    archiveLoan: (userId, loanId) => archiveLoan(userId, loanId, debts),
    deleteLoan: (userId, loanId) => deleteLoan(userId, loanId, debts),
    payInstallment: (userId, input) => registerInstallmentPayment(userId, input, debts),
    simulatePayoff: (userId, input) => simulatePayoff(userId, { ...input, now: new Date() }, debts),
    overdraftCost: (userId, accountId, month) =>
      estimateOverdraftCost(userId, accountId, { month, now: new Date() }, debts),
    listObligations: (userId, until) =>
      listPendingDebtObligations(userId, { until, now: new Date() }, debts),

    listIncomeRules: (userId, opts) => income.listIncomeRules({ userId }, opts),
    createIncomeRule: (userId, input) => income.createIncomeRule({ userId }, input),
    updateIncomeRule: (userId, id, patch) => income.updateIncomeRule({ userId }, id, patch),
    archiveIncomeRule: (userId, id) => income.archiveIncomeRule({ userId }, id),
    setAttendance: (userId, input) => income.setAttendanceOverride({ userId }, input),
    projectIncome: (userId, input) => income.projectIncome({ userId }, input),
    materializeIncome: (userId, input) => income.materializeIncome({ userId }, input),
    materializeDas: (userId, input) => income.materializeDas({ userId }, input),
    confirmIncome: (userId, input) => income.confirmIncomeReceipt({ userId }, input),
    getMeiStatus: (userId, input) => income.getMeiStatus({ userId }, input),
    getMeiProfile: (userId) => income.getMeiProfile({ userId }),
    upsertMeiProfile: (userId, input) => income.upsertMeiProfile({ userId }, input),

    getCaptureContext: (userId) => capture.getCaptureContext(userId),
    previewDraft: capture.previewDraft,
    createFromDraft: capture.createFromDraft,
    undoCapture: capture.undoCapture,
    listMerchantMemory: (userId) =>
      getMerchantsService().listMerchantMemory(userId, todayInBusinessZone()),
  }
  return deps
}
