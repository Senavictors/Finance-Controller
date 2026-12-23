/**
 * Importa um lote normalizado (ADR-033) de um arquivo JSON local para o banco do `.env`.
 *
 *   npm run import:batch -- private/pasta/lote.json             # importa
 *   npm run import:batch -- private/pasta/lote.json --dry-run   # só confere
 *   npm run import:batch -- private/pasta/lote.json --zero-balances
 *
 * O arquivo precisa estar em `private/` (fora do Git: Constituição). Formato:
 *   { "source": "kebab-case", "accounts": [...], "categories": [...], "entries": [...] }
 * conforme `ImportEntriesInput` em `src/server/modules/imports`.
 *
 * `--zero-balances`: histórico importado sem transferências nem pagamentos de fatura deixa o
 * saldo das contas sem sentido. A opção cria, por conta do lote, um ajuste que zera o saldo
 * (fora do orçamento), para o dono informar o saldo real depois. Reexecutar não duplica.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { config as loadEnv } from 'dotenv'

import type { ImportEntriesInput } from '../src/server/modules/imports'

loadEnv({ path: '.env.local', quiet: true })
loadEnv({ path: '.env', quiet: true })

const ZERO_DESCRIPTION = 'Ajuste: histórico importado sem transferências'

function todayNoonUtc(): Date {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
  return new Date(`${day}T12:00:00.000Z`)
}

async function main() {
  const args = process.argv.slice(2)
  const file = args.find((arg) => !arg.startsWith('--'))
  const dryRun = args.includes('--dry-run')
  const zeroBalances = args.includes('--zero-balances')

  if (!file) {
    console.error('Informe o arquivo do lote (dentro de private/).')
    process.exit(1)
  }
  const absolute = path.resolve(file)
  const privateDir = path.resolve('private') + path.sep
  if (!absolute.startsWith(privateDir)) {
    console.error('O lote precisa estar em private/ (dados reais ficam fora do Git).')
    process.exit(1)
  }
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL não definida (.env.local ou .env).')
    process.exit(1)
  }

  const input = JSON.parse(await readFile(absolute, 'utf8')) as ImportEntriesInput

  // Importados sob demanda: `@/server/db` abre o adaptador com `DATABASE_URL` ao ser carregado.
  const { prisma } = await import('../src/server/db')
  const { runImportEntries } = await import('../src/server/modules/imports/service')
  const { getLedgerService } = await import('../src/server/modules/ledger/service')
  const { getAccountsService } = await import('../src/server/modules/accounts/service')

  const owner = await prisma.user.findFirst({ select: { id: true } })
  if (!owner) {
    console.error('Nenhum dono cadastrado: rode `npm run owner:create` antes.')
    process.exit(1)
  }

  const result = await runImportEntries(owner.id, { ...input, dryRun })
  console.log(
    [
      dryRun ? 'Conferência (nada gravado)' : 'Importação concluída',
      `lançamentos no lote: ${result.total}`,
      `${dryRun ? 'a importar' : 'importados'}: ${result.imported}`,
      `já existentes: ${result.duplicates}`,
      `sem categoria: ${result.uncategorized}`,
      `com problema: ${result.issues.length}`,
      `contas criadas: ${result.createdAccounts.length}`,
      `categorias criadas: ${result.createdCategories.length}`,
      `contas desconhecidas: ${result.unknownAccounts.length}`,
      `categorias desconhecidas: ${result.unknownCategories.length}`,
    ].join('\n  '),
  )
  for (const issue of result.issues.slice(0, 20)) {
    console.log(`  problema [${issue.externalId ?? issue.index}]: ${issue.message}`)
  }

  if (zeroBalances && !dryRun && result.unknownAccounts.length === 0) {
    const ledger = getLedgerService()
    const wanted = new Set(
      (input.accounts ?? []).map((account) => account.name.trim().toLocaleLowerCase('pt-BR')),
    )
    const { accounts } = await getAccountsService().listAccounts(owner.id, {
      includeArchived: true,
    })
    let adjusted = 0
    for (const account of accounts) {
      if (!wanted.has(account.name.toLocaleLowerCase('pt-BR'))) continue
      // Só o que já foi efetivado: pendentes e previstos continuam aparecendo como tal.
      const current = account.balance.cleared
      if (current === 0) continue
      const importHash = createHash('sha256')
        .update(`${input.source}\u0000zero-balance\u0000${account.id}`)
        .digest('hex')
      try {
        await ledger.createTransaction(
          { userId: owner.id },
          {
            accountId: account.id,
            kind: 'ADJUSTMENT',
            amount: -current,
            date: todayNoonUtc(),
            description: ZERO_DESCRIPTION,
            status: 'CLEARED',
            source: 'IMPORT',
            review: 'REVIEWED',
            excludeFromBudget: true,
            importHash,
          },
        )
        adjusted += 1
      } catch (error) {
        const code = (error as { code?: string }).code
        if (code !== 'LEDGER_DUPLICATE_KEY') throw error
      }
    }
    console.log(`  saldos zerados por ajuste: ${adjusted} conta(s)`)
  }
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
