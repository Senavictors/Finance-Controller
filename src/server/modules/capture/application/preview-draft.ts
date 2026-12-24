/** Mostra onde o rascunho cairia, sem escrever nada (FC2-F2-03). */
import { previewCapture, type CapturePreview } from '../domain/preview'
import type { CaptureDeps, CaptureDraftInput } from './ports'
import { cycleBoundsOf, isoDay, loadDraftAccounts, todayOf, translateCardsError } from './shared'

export async function previewDraft(
  deps: CaptureDeps,
  userId: string,
  input: CaptureDraftInput,
): Promise<CapturePreview> {
  const { account } = await loadDraftAccounts(deps, userId, input)
  const cycle = await cycleBoundsOf(deps, userId)
  try {
    return previewCapture({
      kind: input.kind,
      isRefund: input.isRefund,
      amountCents: input.amountCents,
      installments: input.installments,
      date: isoDay(input.date),
      today: todayOf(deps),
      account,
      cycle,
    })
  } catch (error) {
    throw translateCardsError(error)
  }
}
