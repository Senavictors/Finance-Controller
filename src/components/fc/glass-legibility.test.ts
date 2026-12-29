import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * FC2-EX-27: guardas estáticas. O sheet é um portal (não aparece em SSR) e a suíte não tem DOM;
 * o comportamento em navegador está registrado na task.
 */
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')
const sheet = read('src/components/fc/sheet.tsx')
const css = read('src/components/fc/fc.css')
const globals = read('src/app/globals.css')

describe('Sheet: trava da rolagem do fundo', () => {
  it('continua modal (a trava do documento vem do Base UI Dialog)', () => {
    expect(sheet).toContain('<Dialog.Root')
    expect(sheet).not.toMatch(/\smodal=/)
  })

  it('o corpo rolável não repassa a rolagem para a página', () => {
    const body = sheet.slice(sheet.indexOf('data-slot="sheet-body"'))
    expect(body).toMatch(/overflow-y-auto overscroll-contain/)
  })
})

describe('Vidro sem backdrop-filter', () => {
  it('sheet e GlassCard (barra de abas) são alcançados pelo fallback', () => {
    expect(sheet).toContain('fc-glass-surface')
    expect(read('src/components/fc/glass-card.tsx')).toContain("cva('fc-glass-surface")
  })

  it('o fallback é um fundo opaco por token', () => {
    expect(css).toMatch(
      /@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\) \{\s*\.fc-glass-surface \{\s*background: var\(--fc-ink-raised\);/,
    )
    expect(read('src/styles/tokens.css')).toMatch(/--fc-ink-raised: #[0-9a-f]{6};/)
  })

  it('fica fora de @layer, senão a utilidade bg-fc-glass-* venceria', () => {
    expect(css).not.toContain('@layer')
    expect(globals).toContain("@import '../components/fc/fc.css';")
  })
})
