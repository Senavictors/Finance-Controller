import { describe, expect, it } from 'vitest'

import { assertTestersEnv } from './env-guard'
import { BLANKED_VARIABLES, applyTestersEnv } from './load-env'

const url = (database = 'fc2_testers', host = '127.0.0.1', query = '') =>
  `postgresql://usuario:senha-ficticia@${host}:5544/${database}${query}`

describe('assertTestersEnv', () => {
  it('aceita o banco de testadores em 127.0.0.1 ou localhost', () => {
    expect(() => assertTestersEnv(url(), url('fc2_testers', 'localhost'))).not.toThrow()
    expect(() =>
      assertTestersEnv(url(), url('fc2_testers', '127.0.0.1', '?schema=public')),
    ).not.toThrow()
  })

  it.each([
    ['ausente', undefined],
    ['vazia', ''],
    ['inválida', 'isto não é uma URL'],
    ['outro protocolo', 'mysql://usuario@127.0.0.1/fc2_testers'],
    ['outro database', url('finance_controller')],
    ['database com sufixo', url('fc2_testers_2')],
    ['sem database', 'postgresql://usuario@127.0.0.1:5544'],
    ['outro host', url('fc2_testers', 'db.example.com')],
    ['host na query', url('fc2_testers', '127.0.0.1', '?host=db.example.com')],
    ['database na query', url('fc2_testers', '127.0.0.1', '?dbname=finance_controller')],
  ])('recusa URL %s em qualquer das duas variáveis', (_, bad) => {
    expect(() => assertTestersEnv(bad, url())).toThrow(/DATABASE_URL/)
    expect(() => assertTestersEnv(url(), bad)).toThrow(/DIRECT_URL/)
  })

  it('não repete a senha na mensagem', () => {
    expect(() => assertTestersEnv(url('finance_controller'), url())).not.toThrow(/senha-ficticia/)
  })
})

describe('applyTestersEnv', () => {
  const file = `DATABASE_URL="${url()}"\nDIRECT_URL="${url()}"\n`

  it('vence o que veio do shell, zera segredos e remove PG*/DOTENV_*', () => {
    const env: Record<string, string | undefined> = {
      DATABASE_URL: url('finance_controller'),
      CRON_SECRET: 'herdado',
      PGHOST: 'db.example.com',
      DOTENV_CONFIG_OVERRIDE: 'true',
    }
    applyTestersEnv(file, env)

    expect(env.DATABASE_URL).toBe(url())
    for (const name of BLANKED_VARIABLES) expect(env[name]).toBe('')
    expect(env).not.toHaveProperty('PGHOST')
    expect(env).not.toHaveProperty('DOTENV_CONFIG_OVERRIDE')
  })

  it('não aceita DIRECT_URL herdada quando falta no arquivo, e não altera o ambiente', () => {
    const env: Record<string, string | undefined> = { DIRECT_URL: url() }
    expect(() => applyTestersEnv(`DATABASE_URL="${url()}"\n`, env)).toThrow(/DIRECT_URL/)
    expect(env).toEqual({ DIRECT_URL: url() })
  })
})
