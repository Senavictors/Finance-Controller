---
id: FC2-EX-20
title: Importação de extrato, seis casos
status: completed
type: feature
owner: api-servidor
created_at: 2026-12-27
updated_at: 2026-12-27
affected_modules: [imports, tools, matching, reports, budget]
related_use_cases: [importEntries, importFile, undoImportBatch, applyTransferSuggestion, applyCardPaymentSuggestion]
related_adrs: [ADR-025, ADR-033]
---

# FC2-EX-20 — Importação de extrato, seis casos

## Contexto

O dono lança tudo pelo conector. Teste de `importar_arquivo` com extrato de conta (`Data,Valor,Identificador,Descrição`) mostrou gravação em dobro, transferência e pagamento de fatura contando como gasto ou ficando de fora e estorno sem categoria.

## Critérios de aceitação (pedido do dono)

- [x] Possível duplicado não é gravado sem confirmação explícita, nos três caminhos.
- [x] Valor igual à soma de lançamentos do dia, na mesma conta, é avisado como possível duplicado.
- [x] Transferência entre contas próprias com par não ambíguo é gravada como transferência.
- [x] "Pagamento de fatura" e Pix para o emissor do cartão não viram gasto.
- [x] Compra e estorno se anulam nos relatórios, também por categoria.
- [x] Período conferido: a simulação lista e a gravação deixa de fora sem a liberação.

## Registro de execução

- Regras puras: `imports/domain/{day-sum,refund-pair,card-payment}.ts`. Orquestração: `imports/application/settle.ts`, sobre o motor e os use-cases de `matching`.
- Sem migration: o desfazer lê o `merge_log` do lote.
- Relatórios e orçamento herdam a categoria da compra no estorno vinculado (`reports/domain/report-row.ts`, `budget/domain/ledger-rows.ts`).
- Tela Importar: "Importar mesmo assim" nos possíveis duplicados e listas de transferências e pagamentos.
- Critério mais estrito que o motor para converter sozinho: as duas descrições precisam indicar transferência.
- Testes existentes atualizados: `importacao-caminhos` (possível duplicado agora fica de fora), `importacao` e `mcp` (mocks), `budget-repository` (filtro do estorno).

## Limites conhecidos

- Estorno em cartão não é vinculado; estorno importado antes da compra também não.
- Lado recriado ao desfazer tem id novo.
- Desfazer o lote anterior de um lado já convertido o mantém (convertido em transferência).
- Se o processo cair entre a gravação e o fechamento do lote, o `merge_log` se perde e o desfazer mantém o par.

## Validação

- `npx tsc --noEmit -p .`: sem erros.
- `npm run lint`: sem erros.
- `npm test`: 266 arquivos passaram e 11 pulados; 3594 testes passaram e 104 pulados.
- `npm run guard:data`: 195 passaram.
- Teste dedicado: `src/server/modules/tools/domains/importacao-extrato-nubank.test.ts`.
- Não verificado: Postgres real (os testes de integração ficam pulados) e a tela no navegador.

## Parecer do QA

Veredito: APROVADO COM RESSALVAS (revisão independente de `07fa9c4..77471d2`, 2026-12-27). Nenhum achado bloqueia a publicação; o primeiro deve ser corrigido logo.

| Critério | Atendido | Evidência |
|---|---|---|
| Possível duplicado não grava sem confirmação | Sim | `importacao-extrato-nubank.test.ts` (casos 1 e 2) |
| Soma do dia | Sim | idem, caso 2; um lançamento gravado só explica uma linha |
| Transferência com par não ambíguo | Sim | caso 3 |
| Pagamento de fatura e Pix ao emissor não viram gasto | Sim, com ressalva | caso 4; achado 1 |
| Compra e estorno se anulam | Sim | caso 5 |
| Período conferido | Sim | caso 6 e "QA: falha no meio e conferência" |

Achados:
1. Importante. Pagamento parcial de mesmo valor no dia seguinte, em outro arquivo, é tratado como "pagamento de fatura já registrado" (`imports/application/import-entries.ts:383`): não grava, `podeForcar` falso, `saldoDivergenteDoBanco` 0. Reprodução: fatura 800,00; arquivo com 300,00 em 01/10; outro arquivo com 300,00 em 02/10; só o primeiro entra. Contorno: `pagar_fatura`. Sugestão: certeza só no mesmo dia e sem `importHash`; o resto vira possível duplicado.
2. Menor. `importar_arquivo` (2131 caracteres) e `importar_lancamentos` (1866) passam de 1500 na descrição.
3. Menor. `possibleDuplicates` é cortado em 100 (`import-entries.ts:960`): os demais só entram na contagem.

Validação: `tsc` sem erros; `lint` sem erros; `npm test` 268 arquivos, 3649 passaram, 4 falhas esperadas, 104 pulados; `guard:data` 195; 107 tools (63 de escrita); `format:check` acusa 20 arquivos, nenhum deste diff. Não verificado: Postgres real, navegador, `next build`.

### Correções (2026-12-27)

1. Pagamento de fatura só é "já registrado" no mesmo dia e sem consumo anterior (o existente é carimbado); a ±1 dia é possível duplicado confirmável e entra em `saldoDivergenteDoBanco`.
2. Descrições: `importar_arquivo` e `importar_lancamentos` com até 1.200 caracteres; detalhe em `docs/integrations/mcp.md`.
3. Possíveis duplicados paginados (100 por vez), com total e `offsetPossiveisDuplicados`; confirmação vale para não listados.

Também: falha de par lista as duas linhas; o `merge_log` é gravado na transação de cada item e lote `PENDING` parado há 15 minutos pode ser desfeito (substitui o limite conhecido sobre queda do processo).

Não verificado: Postgres real (inclusive `appendMergeLog`), navegador e `next build`.
