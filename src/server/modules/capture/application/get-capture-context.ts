/** Tudo que a sheet de captura precisa ao abrir, em uma chamada (FC2-F2-03). */
import { MAX_INSTALLMENTS, isCardConfigured } from '@/server/modules/cards'
import type { CaptureCategory, CaptureDeps } from './ports'
import { todayOf } from './shared'

export interface CaptureContext {
  today: string
  maxInstallments: number
  accounts: {
    id: string
    name: string
    type: string
    issuerKey: string | null
    cardConfigured: boolean
  }[]
  categories: Omit<CaptureCategory, 'isArchived'>[]
  /** Conta do lançamento manual/quick-add mais recente; `null` sem histórico. */
  defaultAccountId: string | null
}

export async function getCaptureContext(
  deps: CaptureDeps,
  userId: string,
): Promise<CaptureContext> {
  const [accounts, categories, defaultAccountId] = await Promise.all([
    deps.accounts.listByUser(userId),
    deps.categories.listByUser(userId),
    deps.history.findLastCaptureAccountId(userId),
  ])
  return {
    today: todayOf(deps),
    maxInstallments: MAX_INSTALLMENTS,
    accounts: accounts
      .filter((account) => !account.isArchived)
      .map((account) => ({
        id: account.id,
        name: account.name,
        type: account.type,
        issuerKey: account.issuerKey,
        cardConfigured: isCardConfigured(account),
      })),
    categories: categories
      .filter((category) => !category.isArchived)
      .map(({ id, name, type, icon, colorKey, parentId }) => ({
        id,
        name,
        type,
        icon,
        colorKey,
        parentId,
      })),
    defaultAccountId,
  }
}
