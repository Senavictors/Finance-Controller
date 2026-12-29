import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTs from 'eslint-config-next/typescript'
import prettier from 'eslint-config-prettier'

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    // Artefatos gerados (relatório de cobertura, cliente Prisma)
    'coverage/**',
    'src/generated/**',
    // Arquivos reais e utilitários locais, fora do Git (Constituição)
    'private/**',
    // Worktrees de agentes e adaptadores (cópias do repositório)
    '.claude/**',
    '.codex/**',
    // Saída do plugin de testadores (FC2-EX-25), fora do Git
    'web-agent-testers/**',
  ]),
])

export default eslintConfig
