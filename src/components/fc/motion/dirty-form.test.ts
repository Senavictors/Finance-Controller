import { describe, expect, it } from 'vitest'

import { createDirtyTracker } from './dirty-form'

const text = (value = '') => ({ type: 'text', value })

describe('createDirtyTracker (arrastar/Esc/scrim não descartam formulário)', () => {
  it('limpo até o valor mudar; volta a limpo se o valor inicial retornar', () => {
    const tracker = createDirtyTracker()
    const name = text('Internet')
    tracker.scan([name])
    expect(tracker.isDirty([name])).toBe(false)
    name.value = 'Internet 2'
    expect(tracker.isDirty([name])).toBe(true)
    name.value = 'Internet'
    expect(tracker.isDirty([name])).toBe(false)
  })

  it('nova varredura não sobrescreve o valor inicial; controle tardio entra como está', () => {
    const tracker = createDirtyTracker()
    const name = text()
    tracker.scan([name])
    name.value = 'abc'
    const late = text('carregado')
    tracker.scan([name, late])
    expect(tracker.isDirty([late])).toBe(false)
    expect(tracker.isDirty([name, late])).toBe(true)
  })

  it('checkbox compara `checked`', () => {
    const tracker = createDirtyTracker()
    const box = { type: 'checkbox', value: 'on', checked: false }
    tracker.scan([box])
    box.checked = true
    expect(tracker.isDirty([box])).toBe(true)
  })

  it('ignora busca e campos ocultos; reset esquece o que viu', () => {
    const tracker = createDirtyTracker()
    const search = { type: 'search', value: '' }
    const hidden = { type: 'hidden', value: '' }
    const name = text()
    tracker.scan([search, hidden, name])
    search.value = hidden.value = 'x'
    expect(tracker.isDirty([search, hidden, name])).toBe(false)
    name.value = 'x'
    tracker.reset()
    tracker.scan([name])
    expect(tracker.isDirty([name])).toBe(false)
  })
})
