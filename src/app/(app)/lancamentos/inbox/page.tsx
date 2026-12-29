import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { ScreenHeader } from '@/components/shell'
import { validateSession } from '@/server/auth'
import { prismaCategoryRepository } from '@/server/modules/categories/infra/default-repository'
import { getReviewService } from '@/server/modules/review/service'

import { ReviewTabs } from '../review-tabs'
import { InboxStack } from './inbox-stack'

export const metadata: Metadata = { title: 'Inbox' }

export default async function InboxPage() {
  const session = await validateSession()
  if (!session) redirect('/login')

  const [{ items }, categories] = await Promise.all([
    getReviewService().listReviewQueue(session.userId),
    prismaCategoryRepository.listByUser(session.userId),
  ])
  const choices = categories
    .filter((c) => !c.isArchived)
    .map(({ id, name, type, parentId }) => ({ id, name, type, parentId }))

  return (
    <>
      <ScreenHeader title="Lançamentos" />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <ReviewTabs active="inbox" pending={items.length} />
        <InboxStack items={items} categories={choices} />
      </div>
    </>
  )
}
