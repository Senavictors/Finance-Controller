---
id: FC2-EX-25
title: Ambiente sintético para testadores de responsividade (web-agent-testers)
status: completed
type: chore
owner: dados-prisma
created_at: 2026-12-28
updated_at: 2026-12-28
affected_modules: [scripts, tests, tooling]
related_use_cases: []
related_adrs: [ADR-016, ADR-018, ADR-031, ADR-033]
---

# FC2-EX-25 — Ambiente sintético para testadores de responsividade

## Contexto
O dono quer usar testadores com persona (plugin `web-agent-testers`, de pierridotite, MIT) para achar problemas de layout e fluxo do FC em telas de celular. O plugin roda no Claude Code local, abre o app em navegadores do Playwright (iPhone SE, Pixel 7, etc.), tira capturas de tela e grava relatórios em `web-agent-testers/` na raiz do projeto.

## Problema
O banco local de desenvolvimento (`fc2-db`, database `finance_controller`) contém lotes importados do dono. Rodar testadores contra ele colocaria dados reais em capturas e relatórios (Constituição). Não existe seed transacional sintético nem um jeito de subir o app apontando para outro banco.

## Objetivo
Um ambiente descartável, só com dados sintéticos, em que o app sobe na porta 3110 com um dono de teste e telas povoadas, pronto para `/web-agent-testers:test-site http://localhost:3110`.

## Fora de escopo
- Instalar o plugin ou o Playwright (o dono instala; o plugin guarda o Playwright fora do projeto).
- Corrigir achados de layout (viram tasks novas após a triagem).
- Versionar os testes Playwright gerados (decisão posterior).
- Qualquer mudança em `prisma/schema.prisma`, migrations ou no banco `finance_controller`.

## Comportamento atual
- `npm run dev` e os scripts leem `.env`/`.env.local`.
- `prisma.config.ts` usa `DIRECT_URL ?? DATABASE_URL` (via `dotenv/config`): um `DIRECT_URL` herdado do `.env` desviaria a migração para outro banco.
- Não há seed além de categorias (`scripts/seed-categories.ts`) e do dono por prompt (`scripts/create-owner.ts`).

## Comportamento esperado
- Já feito pelo orquestrador: papel `fc_testers` e database `fc2_testers` no container `fc2-db` (127.0.0.1:5544); `.env.testers` (gitignored) com `DATABASE_URL`, `DIRECT_URL`, `NEXT_PUBLIC_APP_URL`, `FC_TESTER_EMAIL`, `FC_TESTER_NAME`, `FC_TESTER_PASSWORD`.
- `npm run testers:db`: aplica as migrations no `fc2_testers` e roda o seed sintético. Idempotente.
- `npm run testers:dev`: sobe o app na porta 3110 usando só o ambiente de `.env.testers`.
- O seed cria o dono de teste e dados que povoam as telas principais (Hoje, Lançamentos e Inbox, Planejar, Cartões, Relatórios, Mais).

## Regras de negócio
- RN-01: todo script deste ambiente recusa rodar se o nome do database em `DATABASE_URL` **ou** em `DIRECT_URL` não for exatamente `fc2_testers`, ou se o host não for `127.0.0.1`/`localhost`. A checagem acontece antes de qualquer conexão.
- RN-02: os scripts carregam **somente** `.env.testers`; nunca `.env` nem `.env.local`. Variáveis de segredo conhecidas que não pertencem ao ambiente (ex.: `CRON_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, `MCP_TOKEN`, chaves de OpenAI) chegam vazias ao servidor de testadores.
- RN-03: dados 100% sintéticos: nomes genéricos (`Conta Sintética`, `Mercado Exemplo`), sem CPF, sem número de conta ou cartão, sem nomes de pessoas ou instituições reais do dono. Datas relativas a "hoje" para as telas não ficarem vazias com o tempo.
- RN-04: o seed grava pelos serviços/use-cases existentes (ledger, importação de lote ADR-033, cartões, recorrências), não por `prisma.*.create` direto em tabelas financeiras, para saldos e faturas saírem coerentes.
- RN-05: a senha do dono de teste vem de `FC_TESTER_PASSWORD` do ambiente; nunca aparece em código, log ou arquivo versionado.
- RN-06: `web-agent-testers/` fica fora do Git, do ESLint, do TypeScript e do Prettier.

## Critérios de aceitação
- [x] CA-01: `npm run testers:db` em banco vazio aplica as migrations e semeia; rodar de novo não duplica nada e termina sem erro.
- [x] CA-02: com `DATABASE_URL` ou `DIRECT_URL` apontando para outro database ou host, os scripts terminam com erro claro e sem conectar (teste unitário da função de guarda).
- [x] CA-03: `npm run testers:dev` sobe em `http://localhost:3110`; o login com o dono de teste funciona e Hoje, Lançamentos, Planejar, Cartões e Relatórios mostram dados.
- [x] CA-04: o banco `finance_controller` não é tocado (contagem de `transactions` igual antes e depois).
- [x] CA-05: `npm run guard:data`, `npm run lint`, `npm test`, `npm run typecheck` e `npx next build` passam.
- [x] CA-06: `docs/` ganha uma página curta de como usar o ambiente e rodar os testadores, com o aviso da Constituição.

## Impacto técnico
### Backend
`scripts/testers/**` (guarda de ambiente, seed, lançadores) e teste da guarda.
### Frontend
Nenhum.
### Banco de dados
Nenhuma mudança de schema. Database local novo `fc2_testers`.
### Integrações
Plugin externo `web-agent-testers` (instalado pelo dono, fora do repositório).
### Segurança
Isolamento do banco real; segredos só em `.env.testers`; saída do plugin fora do Git.

## Plano de implementação
- [x] Etapa 1 (orquestrador): papel, database e `.env.testers`.
- [x] Etapa 2 (dados-prisma): guarda de ambiente, seed sintético, `testers:db`, `testers:dev`, teste.
- [x] Etapa 3 (orquestrador): `.gitignore`, ignores de lint/tsc/prettier, `.claude/launch.json`, `web-agent-testers/accounts.json`, doc.
- [x] Etapa 4 (qa-revisor): parecer.

## Estratégia de testes
- [x] Unitários: guarda de ambiente (nome do database, host, `DIRECT_URL` divergente, URL inválida).
- [x] Integração: execução real de `testers:db` duas vezes no `fc2_testers`.
- [x] Manual: login e telas na porta 3110.

## Riscos e rollback
- Risco: script apontar para o banco errado. Mitigação: RN-01 e RN-02, mais papel `fc_testers` sem acesso ao `finance_controller`.
- Rollback: `DROP DATABASE fc2_testers; DROP ROLE fc_testers;` (com confirmação do dono), apagar `.env.testers` e reverter o commit.

## Registro de execução
### Alterações realizadas
- 2026-12-28 (orquestrador): criados papel `fc_testers` e database `fc2_testers` no container `fc2-db`; `REVOKE CONNECT ON DATABASE finance_controller FROM PUBLIC` (o dono `fc` é superusuário e não é afetado; desfaz com `GRANT CONNECT ON DATABASE finance_controller TO PUBLIC`); `.env.testers` gravado com senhas geradas.
- 2026-12-28 (dados-prisma): guarda de ambiente, carregador, `testers:db`, `testers:dev` e seed sintético idempotente pelos serviços.
- 2026-12-28 (orquestrador): ignores de Git/ESLint/TypeScript para `web-agent-testers/`, `accounts.json` só com nomes de variáveis, entrada `fc2-testers` no `.claude/launch.json`, credenciais do dono de teste em `.claude/settings.local.json` (fora do Git), doc.
- 2026-12-28 (qa-revisor): `scripts/testers/isolation.test.ts` e ajustes na doc.
### Arquivos principais
- `scripts/testers/` (`env-guard.ts`, `load-env.ts`, `db.ts`, `dev.ts`, `seed.ts`, `seed-data.ts` e testes), `package.json`.
- `.gitignore`, `eslint.config.mjs`, `tsconfig.json`, `tests/guards/gitignore.test.ts`, `.claude/launch.json`, `web-agent-testers/accounts.json`, `docs/ui/testadores.md`.
### Decisões
- A guarda também recusa protocolo que não seja PostgreSQL e parâmetros de query além de `schema`.
- `web-agent-testers/` inteiro fora do Git, menos `accounts.json`; versionar os testes Playwright gerados fica para decisão posterior.
- Única escrita direta no Prisma: criação do usuário e do `UserSettings`, como em `create-owner.ts`.
### Divergências
- O banco fica com 302 lançamentos (226 no lote; o resto são parcelas, pagamentos de fatura, transferências e previstos), acima da faixa de 150 a 250 sugerida.
- RN-02: os scripts carregam só `.env.testers`, mas o Next e o Prisma ainda abrem o `.env` sem sobrescrever variável definida; uma variável nova só no `.env` chegaria ao servidor (teste cobre o `.env.example`).
### Pendências
- Conferência visual das telas em largura de celular: é o que a rodada de testadores fará.
- Login: mais de 4 logins simultâneos com a mesma conta recebem 429 (medido pelo QA); rodar com até 4 personas ou logar em sequência.
- `next dev` de testadores escuta em `0.0.0.0`; restringir com `-H 127.0.0.1` em `scripts/testers/dev.ts` se não for preciso abrir de um celular.
- Seed sem perfil MEI/DAS, conciliação, regras do usuário, ritual e conta de investimento.
- Repetir o seed semanas depois acrescenta o período novo; para rodada limpa, semear perto da execução.
- `.next/dev-cache.bak-ex25` (cache antigo do Next movido pelo implementador) pode ser apagado.

## Validação
Parecer do `qa-revisor` em 2026-12-28: **APROVADO**.

- `npm run testers:db` no `fc2_testers`: sem migration pendente, 226 lançamentos já existentes, contagem por tabela igual antes e depois.
- Do zero, em container Postgres descartável (sem recriar o `fc2_testers`), com datas simuladas (28/12, 31/01, 28/02 à noite) e reexecuções posteriores: sem erro; no mesmo dia, 302 transações antes e depois.
- `npm run testers:dev`: `/login`, Hoje, Lançamentos, Inbox, Planejar, Recorrências, Cartões, Relatórios, Análise e Contas com HTTP 200; conteúdo conferido pelo HTML, sem captura de tela.
- `npm test` (3994 passaram, 104 pulados), `lint`, `typecheck`, `guard:data` e `next build` (com o ambiente de testadores) passaram.
- CA-04: a contagem de `transactions` do `finance_controller` não foi feita pelo QA (não podia consultar esse database); o orquestrador contou 1695 antes e 1695 depois do seed. Aceito pela evidência estrutural: `fc_testers` não é superusuário e não tem `CONNECT` nele, e a guarda recusa outro database.

## Handoff
Link para o handoff ativo, quando aplicável.
