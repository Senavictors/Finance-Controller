/**
 * Prepara o banco de testadores (FC2-EX-25): migrations e seed sintético. Idempotente.
 *
 *   npm run testers:db
 */
import { spawnSync } from 'node:child_process'

import { REPO_ROOT, loadTestersEnv } from './load-env'

async function main() {
  loadTestersEnv()

  // `prisma.config.ts` importa `dotenv/config` (lê `.env`), que não sobrescreve o que o filho já
  // recebe: `DATABASE_URL` e `DIRECT_URL` vão definidas. A CLI imprime o database de destino.
  const migrate = spawnSync(
    process.execPath,
    [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'],
    { cwd: REPO_ROOT, env: process.env, stdio: 'inherit' },
  )
  if (migrate.status !== 0) throw new Error('prisma migrate deploy falhou; seed não executado.')

  const { seedTesters } = await import('./seed')
  await seedTesters()
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Falha inesperada.')
    process.exitCode = 1
  })
  .finally(() => {
    // O pool do adaptador mantém o processo vivo; encerra explicitamente.
    process.exit(process.exitCode ?? 0)
  })
