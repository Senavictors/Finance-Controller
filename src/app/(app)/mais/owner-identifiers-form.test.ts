import { describe, expect, it } from 'vitest'

import { saveRefusal, toLines } from './owner-identifiers-form'

describe('salvar identificadores', () => {
  it('sem a carga não envia, mesmo com texto', () => {
    expect(saveRefusal(false, 'sintetico nome', '')).toContain('não carregou')
  })

  it('lista vazia não apaga: só "Remover"', () => {
    expect(saveRefusal(true, '  \n ', '')).toContain('Remover')
  })

  it('com algum valor envia', () => {
    expect(saveRefusal(true, 'sintetico nome', '')).toBeNull()
    expect(toLines(' a \n\n b ')).toEqual(['a', 'b'])
  })
})
