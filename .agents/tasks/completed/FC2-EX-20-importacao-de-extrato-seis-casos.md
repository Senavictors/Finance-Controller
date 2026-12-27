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
