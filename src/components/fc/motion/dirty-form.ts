/**
 * "Formulário sujo" genérico: compara cada controle com o valor que ele tinha quando apareceu
 * no sheet. Puro (só lê `type`, `value` e `checked`), para valer em qualquer formulário.
 */
export type FormControlLike = { type: string; value: string; checked?: boolean }

export const FORM_CONTROLS = 'input, textarea, select'

/** Não guardam conteúdo digitado pelo dono (busca é filtro, não preenchimento). */
const IGNORED_TYPES = new Set(['hidden', 'button', 'submit', 'reset', 'image', 'search'])

const read = (control: FormControlLike) =>
  control.type === 'checkbox' || control.type === 'radio'
    ? String(Boolean(control.checked))
    : control.value

export function createDirtyTracker() {
  let initial = new WeakMap<FormControlLike, string>()

  return {
    /** Registra o valor inicial dos controles ainda não vistos. */
    scan(controls: Iterable<FormControlLike>) {
      for (const control of controls) {
        if (!initial.has(control)) initial.set(control, read(control))
      }
    },
    isDirty(controls: Iterable<FormControlLike>): boolean {
      for (const control of controls) {
        if (IGNORED_TYPES.has(control.type)) continue
        const before = initial.get(control)
        if (before !== undefined && before !== read(control)) return true
      }
      return false
    },
    reset() {
      initial = new WeakMap()
    },
  }
}
