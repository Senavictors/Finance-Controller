---
id: FC2-EX-10
title: Estorno importado abate o gasto do ciclo no Flex
status: completed
type: fix
owner: dominio-financeiro
created_at: 2026-12-24
updated_at: 2026-12-24
affected_modules: [budget, reports]
related_use_cases: [getFlex, getAvailable, getPlan]
related_adrs: [ADR-022]
---

# FC2-EX-10 — Estorno importado no Flex

## Contexto
A importação grava o estorno como `ADJUSTMENT` com a tag `estorno`, sem `refundOfId`. O orçamento só lia `EXPENSE` e `INCOME` com `refundOf` de despesa, então a compra cancelada continuava contando.

## Objetivo
Abater o estorno importado do gasto do ciclo, como os relatórios já fazem.

## Fora de escopo
Schema, telas, rotas, tools e ledger.

## Critérios de aceitação
- Compra e estorno importado de mesmo valor zeram o gasto no total, na linha e na categoria.
- Ajuste sem a tag, pagamento de fatura no cartão e lançamento com `excludeFromBudget` não abatem.
- Estorno com `refundOfId` continua abatendo uma vez só.

## Registro de execução
### Alterações realizadas
- `budget/infra` (Prisma e memória): lê `ADJUSTMENT` com a tag e `seriesId` null; o Prisma também traz tags, descrição e tipo da conta.
- `budget/domain/ledger-rows.ts`: o estorno importado vira `EXPENSE` negativa.
- `reports/domain/shared.ts`: `isCardPaymentCredit` aceita só os campos que usa.
- `docs/domain/flex.md`: regra documentada.

### Decisões
- `REFUND_TAG` e `isCardPaymentCredit` vêm de `reports/domain/shared` (domínio puro, já usado por outros módulos), sem repetir a regra no orçamento.

### Divergências
- Nenhuma.

### Pendências
- Sem `refundOfId`, estorno importado de conta recorrente ou de compra fora do orçamento abate o flex, a menos que seja marcado com `excludeFromBudget`.
- Crédito `INCOME` no cartão sem `refundOfId` abate nos relatórios e não no Flex.

## Validação
- `npm run typecheck` ou `npx tsc --noEmit -p .`, `npx vitest run src/server/modules/{budget,reports,imports,tools}`, `npm run lint`, `npm run guard:data`.
- `next build` não executado.
