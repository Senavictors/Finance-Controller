import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { ScreenHeader } from '@/components/shell'
import { validateSession } from '@/server/auth'
import { getAccountsService } from '@/server/modules/accounts/service'
import { isCardConfigured, isCardsError, type CardOverview } from '@/server/modules/cards'
import { getCardsService } from '@/server/modules/cards/service'

import { CardNotConfigured, CardOverviewView, CardStrip, NoCards } from './_components/cards-view'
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

  return (
    <>
      <ScreenHeader title="Cartões" />
      <div className="flex min-w-0 flex-col gap-6">
        <CardStrip cards={cards} selectedId={card.id} />
        {overview ? (
          <CardOverviewView overview={overview} />
        ) : (
          <CardNotConfigured name={card.name} />
        )}
      </div>
    </>
  )
}
