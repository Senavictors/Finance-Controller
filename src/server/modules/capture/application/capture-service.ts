import { createFromDraft } from './create-from-draft'
import { getCaptureContext } from './get-capture-context'
import type { CaptureDeps, CaptureDraftInput, CaptureInput } from './ports'
import { previewDraft } from './preview-draft'
import { undoCapture } from './undo-capture'

/** Fachada da captura: é o que rotas, bot e MCP consomem (ADR-025). */
export function createCaptureService(deps: CaptureDeps) {
  return {
    createFromDraft: (userId: string, input: CaptureInput) => createFromDraft(deps, userId, input),
    previewDraft: (userId: string, input: CaptureDraftInput) => previewDraft(deps, userId, input),
    undoCapture: (userId: string, undoToken: string) => undoCapture(deps, userId, undoToken),
    getCaptureContext: (userId: string) => getCaptureContext(deps, userId),
  }
}

export type CaptureService = ReturnType<typeof createCaptureService>
