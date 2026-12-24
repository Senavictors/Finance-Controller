import { describe, expect, it } from 'vitest'

import { listTools, TOOLS } from './registry'

describe('registro de tools', () => {
  it('não repete nomes e usa snake_case curto', () => {
    const names = TOOLS.map((tool) => tool.name)
    expect(new Set(names).size).toBe(names.length)
    for (const name of names) expect(name).toMatch(/^[a-z][a-z0-9_]{2,63}$/)
  })

  it('toda tool tem título e descrição, e exclusão é sempre de escrita', () => {
    for (const tool of TOOLS) {
      expect(tool.title.length).toBeGreaterThan(3)
      expect(tool.description.length).toBeGreaterThan(20)
      if (tool.destructive) expect(tool.write).toBe(true)
    }
  })

  it('sem escrita habilitada só publica leitura', () => {
    const readOnly = listTools({ writeEnabled: false })
    expect(readOnly.length).toBeGreaterThan(0)
    expect(readOnly.every((tool) => !tool.write)).toBe(true)
    expect(listTools({ writeEnabled: true })).toHaveLength(TOOLS.length)
  })

  it('tool de domínio sem dependências ligadas falha com mensagem segura', async () => {
    const tool = TOOLS.find((item) => item.name === 'listar_contas')
    expect(tool).toBeDefined()
    await expect(
      Promise.resolve().then(() => tool!.run({} as never, { userId: 'sintetico-u' }, {})),
    ).rejects.toThrow('não está disponível')
  })
})
