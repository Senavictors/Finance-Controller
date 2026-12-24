/** Juros embutidos nas parcelas já pagas, lidos pelo repositório do módulo de dívidas. */
import { getDebtsDeps } from '@/server/modules/debts/infra/default-deps'

import type { PaidInstallmentInterest } from '../domain/interest-paid'

export async function listPaidInstallmentInterest(
  userId: string,
): Promise<PaidInstallmentInterest[]> {
  const { loans } = getDebtsDeps()
  const contracts = await loans.listLoans(userId)
  const byLoan = await loans.listInstallmentsByLoans(
    userId,
    contracts.map((loan) => loan.id),
  )
  return [...byLoan.values()]
    .flat()
    .flatMap((item) =>
      item.status === 'PAID' && item.paidAt
        ? [{ paidAt: item.paidAt, interestCents: item.interestCents }]
        : [],
    )
}
