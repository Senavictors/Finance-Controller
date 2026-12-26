---
id: FC2-EX-19
title: Trava por período conferido, por conta
status: completed
type: feature
owner: api-servidor
created_at: 2026-12-26
updated_at: 2026-12-26
affected_modules: [ledger, tools, imports, cards, recurring, capture]
related_use_cases: [createTransaction, createTransfer, updateTransaction, deleteTransaction, importEntries]
related_adrs: [ADR-019, ADR-025, ADR-033]
---

# FC2-EX-19 — Trava por período conferido

## Contexto

Item A5 do parecer do QA da FC2-EX-14: a trava era só por lançamento. Criar um lançamento com data dentro de um período já conferido era aceito e mudava o saldo daquela data sem aviso.

## Critérios de aceitação (pedido do dono)

- [x] Criar, importar ou mover lançamento efetivado com data até a última conferência da conta é recusado por padrão; a mensagem informa a data.
- [x] Um parâmetro explícito (`permitirPeriodoConferido`) libera; a resposta avisa que o saldo da data mudou, mostra a diferença e pede para refazer a conferência.
- [x] Vale para criar_lancamento, tarifa, juros, ajuste, transferência, compra no cartão, importar_lancamentos, importar_arquivo e a tela. A importação lista os itens do período antes de gravar.
- [x] `PLANNED` e mudanças de categoria, tags e notas ficam de fora.
- [x] O ajuste da própria `conferir_saldo` continua permitido.
- [x] Desfazer a conferência libera o período.

## Registro de execução

### Decisões

- Efetivado = tudo que não é `PLANNED` (inclui `PENDING`, que entra no saldo atual).
- A conferência é feita no fim da transação, sobre o efeito líquido por conta; por isso apagar e recriar (matching, revisão) não é recusado, e mudar a data sem sair do período também não.
- A liberação é um escopo (`runWithPeriodGate`), sem mudar assinaturas dos módulos consumidores.
- Vai além do pedido: alterar valor, excluir ou desefetivar lançamento não conciliado do período também exige a liberação.
- Rotinas e desfazer não são recusados, só informam. Promoção por data na fatura do cartão é isenta.
- Sem migration: a data vem de `reconciliations`.

### Arquivos principais

`ledger/domain/period-lock.ts`, `ledger/application/period-guard.ts`, `ledger/application/period-gate.ts`, `ledger/http/period-gate.ts`, `tools/period-lock.ts`, `imports/application/import-entries.ts`, `src/lib/period-fetch.ts`, `components/shell/period-gate-dialog.tsx`, `components/importar/import-reconciled.tsx`.

### Pendências

- Diálogo "Gravar mesmo assim" e prévia da Importar não foram conferidos em navegador; `next build` não foi rodado.
- Sem teste de integração com Postgres para a nova consulta e a concorrência com `conferir_saldo`.
- Parecer do `qa-revisor` pendente.

## Validação

- `npx tsc --noEmit -p .`: sem erros.
- `npm run lint`: sem erros.
- `npm test`: 258 arquivos e 3523 testes aprovados; 11 arquivos e 104 testes pulados (integração sem banco).
- `npm run guard:data`: 4 arquivos, 195 testes aprovados.
