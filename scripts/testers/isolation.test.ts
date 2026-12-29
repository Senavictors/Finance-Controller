/**
 * QA do FC2-EX-25: o ambiente montado pelo carregador sobrevive ao que o Next e o
 * `dotenv/config` (Prisma) fazem com um `.env` hostil. Usa um `.env` sintético em pasta
 * temporária, nunca o do projeto.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { assertTestersEnv } from './env-guard'
import { BLANKED_VARIABLES, REPO_ROOT, applyTestersEnv } from './load-env'

const TESTERS = 'postgresql://usuario:senha-ficticia@127.0.0.1:5544/fc2_testers'
const HOSTILE = 'postgresql://usuario:senha-ficticia@db.example.com:5432/finance_controller'

const require_ = createRequire(path.join(REPO_ROOT, 'package.json'))
const nextEnv = createRequire(require_.resolve('next/package.json')).resolve('@next/env')
const dotenvConfig = require_.resolve('dotenv/config')

let dir: string
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'fc2-testers-qa-'))
  const lines = ['DATABASE_URL', 'DIRECT_URL', ...BLANKED_VARIABLES].map(
    (name) => `${name}="${name.endsWith('URL') ? HOSTILE : 'valor-do-env'}"`,
  )
  writeFileSync(path.join(dir, '.env'), lines.join('\n'))
  writeFileSync(path.join(dir, '.env.local'), lines.join('\n'))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function testersEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    DIRECT_URL: HOSTILE,
  }
  applyTestersEnv(`DATABASE_URL="${TESTERS}"\nDIRECT_URL="${TESTERS}"\n`, env)
  return env
}

/** Roda `code` num processo filho e devolve as variáveis sensíveis que ele enxerga. */
function seenByChild(code: string, preload: string[] = []) {
  const names = JSON.stringify(['DATABASE_URL', 'DIRECT_URL', ...BLANKED_VARIABLES])
  const print = `process.stdout.write('\\n@@' + JSON.stringify(Object.fromEntries(${names}.map((n) => [n, process.env[n] ?? null]))))`
  const child = spawnSync(
    process.execPath,
    [...preload.flatMap((p) => ['-r', p]), '-e', `${code};${print}`],
    { cwd: dir, env: testersEnv() as NodeJS.ProcessEnv, encoding: 'utf8' },
  )
  expect(child.status).toBe(0)
  return JSON.parse(child.stdout.split('\n@@')[1]) as Record<string, string | null>
}

function expectIsolated(seen: Record<string, string | null>) {
  expect(seen.DATABASE_URL).toBe(TESTERS)
  expect(seen.DIRECT_URL).toBe(TESTERS)
  for (const name of BLANKED_VARIABLES) expect(seen[name] ?? '').toBe('')
}

describe('processo filho com .env hostil na pasta', () => {
  it('@next/env (next dev), inclusive na recarga, não traz outro banco nem segredos', () => {
    const load = `const n = require(${JSON.stringify(nextEnv)}); const log = { info() {}, error() {} };`
    const call = (reload: boolean) => `n.loadEnvConfig(process.cwd(), true, log, ${reload})`
    expectIsolated(seenByChild(`${load}${call(false)}`))
    expectIsolated(seenByChild(`${load}${call(false)};${call(true)}`))
  })

  it('dotenv/config (prisma.config.ts) não sobrescreve o que o filho recebe', () => {
    expectIsolated(seenByChild('0', [dotenvConfig]))
  })
})

describe('guarda contra destinos disfarçados', () => {
  it.each([
    'postgresql://u@0.0.0.0:5544/fc2_testers',
    'postgresql://u@127.0.0.1.example.com:5544/fc2_testers',
    'postgresql://127.0.0.1@db.example.com:5544/fc2_testers',
    'postgresql://u@127.0.0.1,db.example.com:5544/fc2_testers',
    'postgresql://u@127.0.0.1:5544/fc2_testers/../finance_controller',
    'postgresql://u@127.0.0.1:5544/fc2%5Ftesters',
    'postgresql://u@127.0.0.1:5544/fc2_testers/',
    'postgresql://u@127.0.0.1:5544/fc2_testers?sslmode=disable&host=db.example.com',
    'postgresql://u@/fc2_testers?host=db.example.com',
    'prisma+postgres://127.0.0.1/fc2_testers',
  ])('recusa %s', (bad) => {
    expect(() => assertTestersEnv(bad, TESTERS)).toThrow(/recusado/)
    expect(() => assertTestersEnv(TESTERS, bad)).toThrow(/recusado/)
  })

  it('remove PG* em qualquer caixa', () => {
    const env: Record<string, string | undefined> = { pghost: 'x', PgDatabase: 'y' }
    applyTestersEnv(`DATABASE_URL="${TESTERS}"\nDIRECT_URL="${TESTERS}"\n`, env)
    expect(env).not.toHaveProperty('pghost')
    expect(env).not.toHaveProperty('PgDatabase')
  })
})

describe('variáveis novas', () => {
  it('toda variável do .env.example é do ambiente de testadores ou chega zerada', () => {
    const example = readFileSync(path.join(REPO_ROOT, '.env.example'), 'utf8')
    const own = ['DATABASE_URL', 'DIRECT_URL', 'NEXT_PUBLIC_APP_URL']
    const names = [...example.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((match) => match[1])
    expect(names.length).toBeGreaterThan(3)
    expect(
      names.filter(
        (n) => !own.includes(n) && !(BLANKED_VARIABLES as readonly string[]).includes(n),
      ),
    ).toEqual([])
  })
})
