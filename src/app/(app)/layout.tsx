import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

import { readPreferences } from '@/components/fc/privacy/preferences'
import { PrivacyProvider } from '@/components/fc/privacy/privacy-provider'
import { AppShell } from '@/components/shell'
import { validateSession } from '@/server/auth/session'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await validateSession()
  if (!session) redirect('/login')

  const jar = await cookies()
  const preferences = readPreferences((name) => jar.get(name)?.value)

  return (
    <PrivacyProvider initial={preferences}>
      <AppShell>{children}</AppShell>
    </PrivacyProvider>
  )
}
