/**
 * Sobe o app na porta 3110 com o ambiente de `.env.testers` (FC2-EX-25).
 *
 *   npm run testers:dev
 *
 * O Next 16 permite um só `next dev` por pasta de projeto (trava em `.next/dev`): encerre o
 * `npm run dev` antes. O `.env` é lido pelo Next, mas não sobrescreve o que já vai definido.
 */
import { spawn } from 'node:child_process'

import { REPO_ROOT, loadTestersEnv } from './load-env'

const PORT = '3110'

try {
  loadTestersEnv()
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Falha inesperada.')
  process.exit(1)
}

const next = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'dev', '-p', PORT], {
  cwd: REPO_ROOT,
  env: process.env,
  stdio: 'inherit',
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => next.kill(signal))
}

next.on('exit', (code) => {
  if (code) {
    console.error(
      'O servidor de testadores não subiu ou caiu. Se a mensagem acima fala em outro servidor ' +
        `em execução, encerre o "next dev" deste projeto; confira também a porta ${PORT}.`,
    )
  }
  process.exit(code ?? 0)
})
