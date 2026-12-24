import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { ImportHistory, SavedMappings } from '@/components/importar/import-history'
import { ImportWizard } from '@/components/importar/import-wizard'
import { ScreenHeader } from '@/components/shell'
import { validateSession } from '@/server/auth'
import { getAccountsService } from '@/server/modules/accounts/service'
import { listImportHistory, listSavedCsvMappings } from '@/server/modules/imports/service'

export const metadata: Metadata = { title: 'Importar' }

/**
 * `Mais > Importar`. Server Component fino: entrega as contas ativas e o histórico; o envio do
 * arquivo (prévia e gravação) passa por `POST /api/imports`.
 */
export default async function ImportarPage() {
  const session = await validateSession()
  if (!session) redirect('/login')

  const [{ accounts }, history, mappings] = await Promise.all([
    getAccountsService().listAccounts(session.userId),
    listImportHistory(session.userId, 10),
    listSavedCsvMappings(session.userId),
  ])
  const options = accounts
    .filter((account) => !account.isArchived)
    .map(({ id, name, type, issuerKey }) => ({ id, name, type, issuerKey }))

  return (
    <>
      <ScreenHeader title="Importar" />
      <div className="mx-auto flex w-full max-w-2xl min-w-0 flex-col gap-8">
        <ImportWizard accounts={options} />
        <ImportHistory items={history} />
        <SavedMappings
          items={mappings.map(({ accountId, accountName }) => ({ accountId, accountName }))}
        />
      </div>
    </>
  )
}
