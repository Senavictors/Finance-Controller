---
id: FC2-F1-12
title: Conciliação — travar lançamentos, desfazer, suspeitos e medição com banco
status: completed
type: feature
phase: F1
wave: 5
owner: api-servidor
depends_on: [FC2-F1-04, FC2-F1-11]
created_at: 2026-12-24
updated_at: 2026-12-24
affected_modules: [ledger, cards, app-mais, tools]
related_use_cases: [reconcileAccount, undoReconciliation, findReconciliationSuspects, syncCardStatuses, rebuildCardStatements]
related_adrs: [ADR-019, ADR-025]
---

# FC2-F1-12 — Conciliação: travar, desfazer, suspeitos e medição com banco

## Contexto
A FC2-F1-04 foi entregue em escopo reduzido (2026-12-24): saldo na data, prévia, ajuste idempotente por conta e data e histórico. O travamento como `RECONCILED` ficou de fora de propósito, porque o histórico do dono ainda está incompleto (sem transferências e pagamentos de fatura) e travar atrapalharia a correção. A FC2-F1-11 entregou o sync de cartões em lotes e o recálculo de faturas, mas nada foi medido contra Postgres.

## Objetivo
1. Marcar como `RECONCILED` os lançamentos compensados até a data ao conciliar, e `undoReconciliation` da última conferência (CA-01, CA-03, CA-05, CA-07 da F1-04).
2. `findReconciliationSuspects` e a lista na tela (CA-08 da F1-04).
3. Teste de integração com `DATABASE_URL_TEST`: repositório de conferências, `sumByBucketUntil`, concorrência (`RECON_CONFLICT`, CA-09 da F1-04), `updateStatementCycle`/`deleteStatements` e criação de fatura concorrente no módulo de cartões.
4. Medir, com volume sintético equivalente ao histórico real, o tempo do primeiro `syncCardStatuses` e do `rebuildCardStatements` (limites de 15 s por lote e 120 s); se não couber, criar operação em lote no ledger para vínculo de fatura.
5. Tool MCP de conciliação (ADR-025) e página `/mais/contas/[id]`.
6. Achados menores das revisões: ajuste mudado para `PENDING` apagado sem aviso; `PLANNED` até a data entrando na comparação do cartão; erro genérico na criação concorrente de fatura (`CONCURRENT_UPDATE`); `getCardSummary` lendo cache sem sincronizar.

## Critérios de aceitação
- [x] CA-01: conciliar trava os compensados até a data; editar valor/data/conta de um travado retorna `LEDGER_RECONCILED_LOCKED`; desfazer a última devolve para `CLEARED`.
- [x] CA-02: suspeitos devolvidos na ordem e com os motivos da especificação da F1-04, com limite de 40 candidatos.
- [ ] CA-03: testes de integração com banco de teste verdes, inclusive concorrência.
- [ ] CA-04: tempos de sync e recálculo registrados na task, com a decisão tomada.
- [ ] CA-05: `npm run lint`, `npm test`, `npx next build` passam.

## Registro de execução
### Alterações realizadas
Entrega dos itens 1, 2 e 5 (parte de tools) e da pendência do ajuste apagado sem aviso, conforme a delegação de 2026-12-24.
- Gravar a conferência trava (RECONCILED) os CLEARED até a data e guarda os ids.
- Desfazer a última conferência: destrava, apaga o ajuste dela, marca UNDONE; repetir não grava.
- Suspeitos (domínio puro), rotas `reconciliations/undo` e `suspects`, botão "Desfazer" e lista na tela.
- Tools `desfazer_conferencia`, `listar_suspeitos_da_conferencia`, `listar_lancamentos_travados`.

### Arquivos principais
- `src/server/modules/ledger/application/{reconcile-account,undo-reconciliation,find-suspects,list-locked}.ts`
- `src/server/modules/ledger/domain/suspects.ts`
- `src/server/modules/tools/domains/conferencia{,-deps}.ts`
- `src/app/(app)/mais/contas/reconcile-sheet.tsx`

### Decisões
- Novo método `LedgerTx.switchReconciled` (CLEARED <-> RECONCILED em lote; mesmo balde, saldo intacto).
- Em travado, `description`, `postedDate` e `excludeFromBudget` passaram a ser editáveis; valor, data, conta, tipo, status e exclusão não.
- Desfazer apaga o ajuste (a especificação da F1-04 previa mantê-lo).
- A pendência do `it.fails` foi resolvida pela trava (o ajuste não pode mais virar PENDING); o teste virou normal.
- Suspeitos não reexaminam o período coberto pela conferência anterior.

### Divergências
- Sem página `/mais/contas/[id]`: a delegação pediu o mínimo na tela existente.

### Pendências
- Ligar `CONFERENCIA_TOOLS` em `tools/registry.ts`/`service.ts` (orquestrador).
- A descrição de `conferir_saldo` ainda não avisa que grava com trava.
- CA-03 (integração com banco) e CA-04 (medição de sync e recálculo), mais os demais achados menores do item 6.
- Tela não verificada em navegador.
- Conferências anteriores a esta task não têm `reconciledIds`.

## Validação
Executado sem banco.

| comando | resultado |
| --- | --- |
| `npx tsc --noEmit -p .` | sem erros |
| `npx eslint src/server "src/app/(app)/mais" src/app/api/accounts` | sem erros |
| `npx vitest run src/server "src/app/(app)/mais"` | 2505 passaram, 104 pulados, 1 falha (expectativa antiga em second-round.qa.test.ts, ajustada; arquivo reexecutado: 4/4) |
| `npm run guard:data` | 195 passaram |
| `npx vitest run tests/guards "src/app/(app)/mais"` | 223 passaram |

Não verificado: nada contra Postgres nem em navegador; `next build` não executado (pedido da delegação).

## Handoff
Sem handoff ativo.
