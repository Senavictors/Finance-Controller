/**
 * Guarda do ambiente de testadores (FC2-EX-25, RN-01). Puro: roda antes de qualquer conexão.
 * As mensagens nunca repetem a URL (ela carrega a senha).
 */

export const TESTERS_DATABASE = 'fc2_testers'

const ALLOWED_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost'])
const PROTOCOLS: ReadonlySet<string> = new Set(['postgres:', 'postgresql:'])
/** Parâmetros como `host` ou `dbname` na query mudariam o destino por baixo da checagem. */
const ALLOWED_PARAMS: ReadonlySet<string> = new Set(['schema'])

function assertTesterUrl(name: string, value: string | undefined): void {
  const fail = (reason: string): never => {
    throw new Error(`Ambiente de testadores recusado: ${name} ${reason}`)
  }
  if (!value || value.trim().length === 0) fail('está ausente.')

  let url: URL
  try {
    url = new URL(value!)
  } catch {
    return fail('não é uma URL válida.')
  }
  if (!PROTOCOLS.has(url.protocol)) fail('não é uma URL do PostgreSQL.')
  if (!ALLOWED_HOSTS.has(url.hostname)) {
    fail(`aponta para o host "${url.hostname}"; só 127.0.0.1 ou localhost.`)
  }
  const database = url.pathname.slice(1)
  if (database !== TESTERS_DATABASE) {
    fail(`aponta para o database "${database}"; só "${TESTERS_DATABASE}".`)
  }
  for (const param of url.searchParams.keys()) {
    if (!ALLOWED_PARAMS.has(param)) fail(`tem o parâmetro não permitido "${param}".`)
  }
}

/** Lança se qualquer uma das duas URLs não for o banco local de testadores. */
export function assertTestersEnv(
  databaseUrl: string | undefined,
  directUrl: string | undefined,
): void {
  assertTesterUrl('DATABASE_URL', databaseUrl)
  assertTesterUrl('DIRECT_URL', directUrl)
}
