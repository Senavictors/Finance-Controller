import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { ScreenHeader } from '@/components/shell'
import { validateSession } from '@/server/auth'
import { getAccountsService } from '@/server/modules/accounts/service'
import { isCardConfigured, isCardsError, type CardOverview } from '@/server/modules/cards'
import { getCardsService } from '@/server/modules/cards/service'
import { getLedgerService } from '@/server/modules/ledger/service'

import { CardNotConfigured, CardOverviewView, CardStrip, NoCards } from './_components/cards-view'
import { buildActionsData, type ActionsData } from './actions-ui'
import { activeCards, firstParam, selectCard } from './cartoes-ui'

export const metadata: Metadata = { title: 'Cartões' }

/**
 * Cartões: fatura, limite e parcelas do cartão escolhido. Server Component fino; o cartão e a
 * fatura vêm da URL (`?cartao=<accountId>&fatura=<AAAA-MM>`).
 */
export default async function CartoesPage({
  searchParams,
}: {
  searchParams: Promise<{ cartao?: string | string[]; fatura?: string | string[] }>
}) {
  const session = await validateSession()
  if (!session) redirect('/login')

  const params = await searchParams
  const { accounts } = await getAccountsService().listAccounts(session.userId)
  const cards = activeCards(accounts)
  const card = selectCard(cards, firstParam(params.cartao))

  if (!card) {
    return (
      <>
        <ScreenHeader title="Cartões" />
        <NoCards />
      </>
    )
  }

  let overview: CardOverview | null = null
  if (isCardConfigured(card)) {
    try {
      overview = await getCardsService().getCardOverview({ userId: session.userId }, card.id, {
        statementKey: firstParam(params.fatura),
      })
    } catch (error) {
      if (!isCardsError(error) || error.code !== 'CARD_NOT_CONFIGURED') throw error
    }
  }

  let actions: ActionsData | undefined
  const refunds = overview
    ? Object.fromEntries(
        await getLedgerService().summarizeRefunds(
          { userId: session.userId },
          overview.selected.items.map((item) => item.txn),
        ),
      )
    : {}
  if (overview) {
    // O serviço de cartões não lista compras; a composição das tools já faz essa leitura.
    const { getCartoesDeps } = await import('@/server/modules/tools/domains/cartoes-deps')
    const purchases = await getCartoesDeps().listPurchases(session.userId, card.id)
    actions = buildActionsData(overview, accounts, purchases)
  }

  return (
    <>
      <ScreenHeader title="Cartões" />
      <div className="flex min-w-0 flex-col gap-6">
        <CardStrip cards={cards} selectedId={card.id} />
        {overview ? (
          <CardOverviewView overview={overview} actions={actions} refunds={refunds} />
        ) : (
          <CardNotConfigured name={card.name} />
        )}
      </div>
    </>
  )
}
