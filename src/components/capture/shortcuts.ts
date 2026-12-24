/** Decide se um `keydown` abre a captura (`/` e Cmd/Ctrl+K). Puro. */

export type ShortcutEvent = {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  repeat?: boolean
  isComposing?: boolean
  defaultPrevented?: boolean
  target: unknown
}

const EDITABLE_TAGS: ReadonlySet<string> = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

export function isEditableTarget(target: unknown): boolean {
  const element = target as { tagName?: unknown; isContentEditable?: unknown } | null
  if (!element) return false
  if (element.isContentEditable === true) return true
  return typeof element.tagName === 'string' && EDITABLE_TAGS.has(element.tagName.toUpperCase())
}

export function shouldOpenCapture(event: ShortcutEvent, isOpen: boolean): boolean {
  if (isOpen || event.defaultPrevented || event.repeat || event.isComposing || event.altKey) {
    return false
  }
  // Cmd/Ctrl+K vale mesmo dentro de um campo.
  if (event.metaKey || event.ctrlKey) return !event.shiftKey && event.key.toLowerCase() === 'k'
  return event.key === '/' && !isEditableTarget(event.target)
}
