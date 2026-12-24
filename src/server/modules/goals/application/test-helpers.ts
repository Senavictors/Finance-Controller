import { InMemoryCardsRepository } from '@/server/modules/cards/infra/in-memory-cards-repository'
import { createLoan } from '@/server/modules/debts'
import {
  InMemoryCardRevolvingReader,
  InMemoryCategoryKeyLookup,
  InMemoryLoanRepository,
} from '@/server/modules/debts/infra/in-memory-loan-repository'
import { OTHER_USER, USER, day, makeLedgerEnv } from '@/server/modules/ledger/testing'
import { InMemoryGoalRepository } from '../infra/in-memory-goal-repository'
import type { GoalsDeps } from './ports'

export { OTHER_USER, USER, day }

/**
 * Ledger, cartões, dívidas e metas em memória. Contas sintéticas do ledger (`acc-a`, `acc-b`,
 * `acc-sav`, `acc-card`, `acc-other`); hoje = 2026-10-05.
 */
export function makeGoalsEnv() {
  const ledger = makeLedgerEnv()
  const goals = new InMemoryGoalRepository()
  const loans = new InMemoryLoanRepository()
  const cards = new InMemoryCardsRepository()
  cards.addAccount({
    id: 'acc-card',
    userId: USER,
    type: 'CREDIT_CARD',
    creditLimit: 500_000,
    closingDay: 10,
    dueDay: 17,
  })
  const clock = () => new Date('2026-10-05T15:00:00.000Z')
  let seq = 0
  let loanSeq = 0
  let cardSeq = 0
  const deps: GoalsDeps = {
    goals,
    ledger: ledger.svc,
    debts: {
      loans,
      ledger: ledger.svc,
      cardStatements: new InMemoryCardRevolvingReader(),
      categories: new InMemoryCategoryKeyLookup(),
      newId: () => `loan-${++loanSeq}`,
    },
    cards: { repo: cards, clock, uuid: () => `card-id-${++cardSeq}` },
    categories: { exists: async (userId, id) => userId === USER && id === 'cat-ok' },
    clock,
    newId: () => `goal-${++seq}`,
  }

  /** Empréstimo fictício de R$ 10.000,00 em 10 parcelas, 3 já pagas (saldo R$ 7.000,00). */
  async function makeLoan(userId = USER, accountId = 'acc-a') {
    const { loan } = await createLoan(
      userId,
      {
        kind: 'PERSONAL',
        name: 'Empréstimo fictício',
        accountId,
        principalCents: 1_000_000,
        monthlyRate: 0,
        installmentCount: 10,
        firstDueDate: day('2026-08-10'),
        alreadyPaidInstallments: 3,
      },
      deps.debts,
    )
    return loan
  }

  return { ledger, goals, loans, cards, deps, makeLoan }
}
