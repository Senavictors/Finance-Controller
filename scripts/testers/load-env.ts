/**
 * Carrega SOMENTE `.env.testers` (FC2-EX-25, RN-02). Precisa rodar antes de qualquer import de
 * `src/server/db`, que abre o adaptador com `DATABASE_URL` ao ser carregado.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { parse } from 'dotenv'

import { assertTestersEnv } from './env-guard'

export const REPO_ROOT = path.resolve(__dirname, '..', '..')

/**
 * Chegam VAZIAS (e não ausentes): assim o `next dev` e o `dotenv/config` do Prisma, que leem o
 * `.env` mas não sobrescrevem variável já definida, não as trazem de volta.
 */
export const BLANKED_VARIABLES = [
  'CRON_SECRET',
  'TELEGRAM_WEBHOOK_SECRET',
  'TELEGRAM_BOT_TOKEN',
  'MCP_TOKEN',
  'MCP_WRITE_ENABLED',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'SESSION_SECRET',
  'DATABASE_URL_TEST',
  'SHADOW_DATABASE_URL',
  'OWNER_EMAIL',
  'OWNER_NAME',
] as const

/** `PG*` completa URL no driver; `DOTENV_*` faria o `dotenv/config` sobrescrever o ambiente. */
const REMOVED_PREFIXES = ['PG', 'DOTENV_']

/** Aplica o conteúdo de `.env.testers` sobre `target`, depois de passar pela guarda. */
export function applyTestersEnv(content: string, target: Record<string, string | undefined>): void {
  const parsed = parse(content)
  // Sobre o que veio do arquivo: nada herdado do shell completa uma URL que falte.
  assertTestersEnv(parsed.DATABASE_URL, parsed.DIRECT_URL)

  for (const name of Object.keys(target)) {
    if (REMOVED_PREFIXES.some((prefix) => name.toUpperCase().startsWith(prefix))) {
      delete target[name]
    }
  }
  Object.assign(target, parsed)
  for (const name of BLANKED_VARIABLES) target[name] = ''
}

export function loadTestersEnv(): void {
  let content: string
  try {
    content = readFileSync(path.join(REPO_ROOT, '.env.testers'), 'utf8')
  } catch {
    throw new Error('Ambiente de testadores recusado: não foi possível ler .env.testers na raiz.')
  }
  applyTestersEnv(content, process.env)
}
