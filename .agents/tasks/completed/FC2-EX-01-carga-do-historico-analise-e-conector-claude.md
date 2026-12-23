---
id: FC2-EX-01
title: Carga do histórico, telas de análise e conector do Claude com escrita
status: completed
type: feature
owner: orquestrador
created_at: 2026-12-23
updated_at: 2026-12-23
affected_modules: [imports, reports, tools, app/hoje, app/lancamentos, app/mais/analise, api/mcp, shell]
related_use_cases: [importEntries, analyze, handleMcpMessage]
related_adrs: [ADR-033, ADR-025, ADR-019, ADR-018]
---

# FC2-EX-01 — Carga do histórico, análise e conector do Claude

## Contexto
O dono organizou o ano com um assistente (Claude) e pediu que o FC 2.0 recebesse esse histórico, mostrasse uma análise completa no iPhone e no desktop e aceitasse novos lançamentos enviados pelo assistente. Task fora das fases do `PLANS.md`, registrada no ADR-033.

## Problema
As telas Hoje e Lançamentos eram "Em breve", não havia importação (F4) nem MCP (F5), e o app ainda não tinha dados.

## Objetivo
Ter o histórico no ledger, ver análise e diagnóstico, e deixar o assistente gravar extratos e faturas com segurança.

## Fora de escopo
Parsers de PDF/OFX/CSV, conciliação de saldo (F1-04), orçamento e "disponível para gastar" (F3), bot do Telegram, OAuth no MCP, tabela `McpToken`.

## Regras de negócio
- RN-01: o mesmo `source` + `externalId` nunca entra duas vezes.
- RN-02: todo lançamento importado passa pelo ledger.
- RN-03: estorno abate o gasto da categoria; não é renda.
- RN-04: previsto (`PLANNED`) não entra nos totais realizados.
- RN-05: escrita pelo MCP só com `MCP_WRITE_ENABLED=true`; sem token válido, 401.
- RN-06: nenhum dado real em arquivo versionado.

## Critérios de aceitação
- [x] CA-01: importar o lote duas vezes resulta nos mesmos lançamentos (segunda vez: tudo "já existente").
- [x] CA-02: soma de gastos e entradas no banco bate com a origem.
- [x] CA-03: `/api/mcp` responde `initialize`, `tools/list` e `tools/call`; 401 sem token; tools de escrita ausentes com a escrita desligada.
- [x] CA-04: Hoje, Lançamentos e Mais > Análise renderizam em 430 px sem rolagem horizontal e em duas colunas no desktop.
- [x] CA-05: `npm test`, `npm run lint`, `npm run typecheck`, `npx next build` e `npm run guard:data` passam.

## Registro de execução
### Alterações realizadas
- `src/server/modules/imports`: lote normalizado, idempotência, criação de contas/categorias que faltam, `dryRun`.
- `scripts/import-batch.ts` + `npm run import:batch` (só lê de `private/`; `--dry-run`, `--zero-balances`).
- `src/server/modules/reports`: `analyze`, diagnóstico por regras, normalização de estabelecimento, leitor Prisma somente leitura.
- `src/server/modules/tools` + `src/app/api/mcp/route.ts`: 6 tools e servidor MCP sem estado.
- Telas: `hoje`, `lancamentos`, `mais/analise`; blocos em `src/components/insights`; shell mais largo no desktop.
- `eslint.config.mjs` ignora `private/`; `.env.example` ganhou `MCP_WRITE_ENABLED`.

### Decisões
Ver ADR-033.

### Divergências
- ADR-025 previa MCP de leitura por padrão e escrita em dois passos com rascunho; aqui a escrita é direta, protegida por `dryRun`, idempotência e interruptor de ambiente.
- Navegação (ADR-017) mantida: a análise entrou em Mais > Análise, com atalho no cabeçalho de Hoje.

### Pendências
- Dono: criar o usuário em produção (`npm run owner:create`), ratificar o ADR-033 e ajustar limite/fechamento dos cartões criados com valores provisórios.
- Conciliação de saldo real por conta (FC2-F1-04).
- Auditoria das chamadas do MCP em `AgentRun` e token por cliente (`McpToken`).

## Validação
- `npx vitest run`: 105 arquivos, 1683 testes passando (104 de integração pulados por falta de `DATABASE_URL_TEST`).
- `npm run lint`, `npx tsc --noEmit`, `npx next build`, `npm run guard:data`: sem erros.
- Manual: importação local em Postgres 16 (duas vezes, sem duplicar); `curl` no `/api/mcp` (401, handshake, lista, resumo, importação a seco); telas conferidas em 1211 px e 430 x 932 px.
