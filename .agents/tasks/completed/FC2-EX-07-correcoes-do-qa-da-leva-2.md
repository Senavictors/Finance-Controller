---
id: FC2-EX-07
title: Correções do QA da leva 2
status: completed
type: fix
owner: dominio-financeiro
created_at: 2026-12-24
updated_at: 2026-12-24
affected_modules: [review, rules, reports, tools, goals, app/lancamentos]
related_use_cases: [resolveReviewItem, addContribution]
related_adrs: [ADR-019, ADR-024, ADR-025]
---

# FC2-EX-07 — Correções do QA da leva 2

## Contexto
O QA vetou a regra de "sempre usar esta categoria": chaves como `transferencia enviada` capturavam todo Pix.

## Objetivo
Corrigir os quatro defeitos, cada um com teste.

## Fora de escopo
Schema, registro de tools, importação de arquivo.

## Critérios de aceitação
- Descrição genérica não vira regra ampla; falha ao salvar a regra não deixa o item revisado.
- Pagamento de fatura não abate gasto nem vira renda nos relatórios.
- Lançamento do conector sem categoria entra na revisão; ajuste de conciliação não.
- Falha na resposta do aporte não permite duplicar.

## Registro de execução
### Alterações realizadas
- `rules/domain/generic-key.ts`: `isGenericMerchantKey` e `specificPartOf`.
- `review`: regra por `rawDescription contains` quando a chave é genérica, ou nenhuma, com `warning`; regra salva antes de marcar revisado; ajuste de conciliação fora da fila.
- `tools`: `revisar_lancamento` devolve condição e aviso; `criar_lancamento` sem categoria grava `NEEDS_REVIEW`.
- `reports/domain`: `isCardPaymentCredit`.
- `goals/add-contribution.ts`: visão montada antes de qualquer escrita.
- Inbox: aviso em toast.

### Decisões
- `payStatement` grava par `CARD_PAYMENT` e a importação de arquivo descarta o que reconhece como pagamento; o lote normalizado aceita `income`/`refund` em cartão, então a exclusão usa a descrição (`inferNonSpendingKind`).

### Divergências
- A marca de revisão de `criar_lancamento` fica em `contas.ts` (testável), não em `contas-deps.ts`.

### Pendências
- Regras amplas já gravadas não são alteradas.
- Pagamento de fatura com descrição fora dos padrões, enviado como entrada no lote, ainda conta como estorno.
- A regra é salva fora da transação da revisão: se a revisão falhar depois, a regra permanece.

## Validação
- `npx tsc --noEmit -p .`, `npx eslint src`, `npx vitest run src/server "src/app/(app)/lancamentos"`, `npm run guard:data`.
- `next build` não executado.
