---
id: ADR-033
title: Lote normalizado de importação, MCP com escrita para o assistente do dono e hospedagem na Railway
status: proposed
date: 2026-12-23
deciders: [dono (escolhas de 2026-12-23: seguir pela fc2, Railway, conector com escrita), orquestrador]
related_tasks: [FC2-EX-01, FC2-F4-01, FC2-F5-01, FC2-F5-06, FC2-F6-03]
supersedes: []
amends: [ADR-025, ADR-030]
---

# ADR-033 — Lote normalizado, MCP com escrita e Railway

## Contexto
O dono passou a usar um assistente (Claude) que lê extratos e faturas e já organiza ganhos e gastos. Em 2026-12-23 ele pediu três coisas que divergem do plano original do FC 2.0:

1. carregar o histórico que o assistente já organizou, em vez de esperar os parsers de PDF/OFX/CSV da F4;
2. um conector para o assistente **gravar** lançamentos (ADR-025 previa MCP só de leitura por padrão, com escrita em dois passos `propose_transaction` → `commit_draft`);
3. hospedar na **Railway** (ADR-016/030 assumiam Vercel + Neon e Vercel Cron).

Também pediu análise completa do que já existe, no celular e no desktop.

## Decisão
1. **Lote normalizado** (`src/server/modules/imports`): formato único para quem já leu o extrato fora do app — `source` (rótulo estável em kebab-case, sem dado pessoal), `entries[]` (`externalId`, data, valor em centavos positivo, `kind` `expense`/`income`/`refund`, conta, categoria, descrição, situação, tags) e, opcionalmente, contas e categorias a criar. Idempotente por `importHash = sha256(source + externalId)`; cada lançamento é gravado pelo ledger (`createTransaction`), nunca direto no banco. O lote fica registrado em `ImportBatch` com `kind = CSV` e o `source` em `fileLabel` (sem migration nova). `dryRun` confere sem gravar. O mesmo use-case serve o script local (`npm run import:batch`, só lê de `private/`) e a tool do MCP.
2. **Estorno** entra como `ADJUSTMENT` positivo com a tag `estorno` e a categoria do gasto original; os relatórios abatem da despesa da categoria. Não cria renda.
3. **Visão de gastos x saldo bancário**: o lote não traz transferências entre contas próprias nem pagamento de fatura, então o saldo das contas não fecha com o banco. O script oferece `--zero-balances`, que cria um `ADJUSTMENT` fora do orçamento zerando o saldo efetivado de cada conta do lote; o saldo real entra depois por conciliação (FC2-F1-04).
4. **MCP com escrita** (`src/app/api/mcp`, `src/server/modules/tools`): Streamable HTTP sem estado, `Authorization: Bearer <MCP_TOKEN>` (o conector personalizado do Claude aceita cabeçalho fixo; OAuth fica fora). Tools de leitura sempre; tools de escrita (`importar_lancamentos`, `atualizar_lancamento`, `excluir_lancamento`) só com `MCP_WRITE_ENABLED=true`. O fluxo em dois passos do ADR-025 é atendido por `dryRun` seguido da chamada real, mais a idempotência. O usuário das tools é o único dono cadastrado.
5. **Relatórios** (`src/server/modules/reports`): domínio puro que recebe lançamentos e devolve totais, séries e um diagnóstico por regras explícitas (sem IA). É a fonte das telas Hoje, Lançamentos e Mais > Análise e da tool `resumo_financeiro`. Antecipa parte da FC2-F6-03.
6. **Railway**: app Next (`next build` / `next start`) e Postgres na Railway; migração continua manual (`npm run db:deploy`). Jobs agendados (ADR-030) passam a ser um serviço cron da Railway chamando as rotas com `CRON_SECRET`, quando existirem.
7. **Desktop**: o shell alarga para 1120 px a partir de 1024 px (a tab bar mantém a largura do celular); telas de análise usam duas colunas.

## Consequências
- F4 (parsers) deixa de ser pré-requisito para ter dados; continua válida para importar arquivo direto no app.
- FC2-F5-01 e FC2-F5-06 ficam parcialmente entregues (registro com 6 tools; faltam `McpToken` por token, auditoria em `AgentRun` e as demais tools).
- Risco: escrita por um agente externo. Mitigações: segredo único fora do Git, escrita desligada por padrão, validação Zod, idempotência, erro interno nunca vaza, `excluir_lancamento` marcado como destrutivo.
- Dados reais continuam fora do Git: lote, planilha e conversor ficam em `private/`.

## Ratificação
- [ ] Dono confirma os itens 1 a 7 (ou indica ajustes).
