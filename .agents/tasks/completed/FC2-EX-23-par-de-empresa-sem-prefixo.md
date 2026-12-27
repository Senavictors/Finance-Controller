---
id: FC2-EX-23
title: Par de devolução de empresa sem depender do prefixo do banco
status: completed
type: feature
owner: dominio-financeiro
created_at: 2026-12-27
updated_at: 2026-12-27
affected_modules: [ledger, reports, tools]
related_use_cases: [suggestRefundLinks, applyRefundLinks]
related_adrs: [ADR-025, ADR-033]
---

# FC2-EX-23 — Par de empresa sem prefixo

## Contexto

A origem do reembolso por Pix era lida pelo começo da descrição, que só um banco usa. Com apenas o nome da empresa, o reembolso ficava `indefinido` e nunca recebia sugestão.

## Pedido do dono

"Para os próximos, sugira o par quando for empresa, com mesma conta, valor e dia, sem depender do prefixo do Nubank."

## Critérios de aceitação

- [x] `indefinido` com um único gasto da mesma conta, valor, dia e contraparte entra em `reembolsosDeEmpresa` (`mesma-contraparte-mesmo-dia`).
- [x] Zero ou vários gastos, outra conta, outro dia ou outra contraparte: só listado.
- [x] `pessoa` nunca recebe sugestão; `empresa` com prefixo não mudou.
- [x] Um gasto não se repete entre as sugestões; gasto já devolvido por inteiro não entra.
- [x] Nada é gravado sem `pares`; `dryRun` continua `true` por padrão.

## Registro de execução

- `sameCounterparty` e `suggestSameDayPairs` em `reports/domain/refund-match.ts`; composição em `ledger/application/refund-links.ts`.
- Mesma contraparte: nome sem acento, caixa, pontuação, começo do banco e terminação societária, até o primeiro " - ". O nome inteiro do reembolso é o nome do gasto ou aparece nele em palavras inteiras seguidas (5 caracteres ou mais). O critério de primeiro termo foi descartado porque nomes diferentes começam igual.
- `applyRefundLinks` recusava todo reembolso sem prefixo, inclusive em `pares`. Passou a aceitar o `indefinido` só no par que a rotina sugere (ou já gravado, para poder repetir).
- Descrições das duas tools, `docs/domain/ledger.md` e `docs/integrations/mcp.md` atualizados. Sem mudança de schema.

## Limites conhecidos

- Nome abreviado ou cortado de forma diferente entre o gasto e o reembolso não gera sugestão.
- O nome do gasto precisa vir antes do primeiro " - " (depois do começo do banco).
- Pessoa cuja descrição não traz o prefixo não se distingue de empresa; o par só grava com aprovação.
- Não verificado em Postgres real nem com extrato real.

## Validação

- `npm run lint`: sem erros nem avisos.
- `npm run typecheck`: sem erros.
- `npm test -- --maxWorkers=4`: 279 arquivos passaram e 11 pulados; 3805 testes passaram e 104 pulados.
- `prettier --check` nos arquivos alterados: sem diferenças.
- `npm run guard:data`: passou.
- `next build` não foi rodado.
