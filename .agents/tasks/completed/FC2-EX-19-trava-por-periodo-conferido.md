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

## Parecer do QA

**Veredito (26/12/2026, `ed15966..d70bb55`): APROVADO COM RESSALVAS.** Nenhum achado impede a publicação; os itens 1 a 3 devem virar correção em seguida.

| Critério | Situação |
| --- | --- |
| Recusa por padrão com a data | Atendido, com o furo do item 1 |
| Liberação explícita avisa, mostra a diferença e pede reconferência | Parcial: API e tools atendem; a tela não mostra a diferença (item 2) |
| Vale para os caminhos listados; importação lista antes de gravar | Parcial: duplicado forçado (item 3) |
| `PLANNED` e rótulos fora | Atendido (ressalva do item 4) |
| Ajuste de `conferir_saldo` permitido | Atendido |
| Desfazer a conferência libera | Atendido |

Achados:

1. Importante. `PENDING -> CLEARED` e `CLEARED -> PENDING` em conta que não é cartão mudam o saldo conferido (que soma só compensados) sem recusa nem aviso: `ledger/domain/period-lock.ts:36`. A decisão "desefetivar exige liberação" não vale para `CLEARED -> PENDING`. A doc `docs/domain/reconciliacao.md` ("já contava") está errada.
2. Importante. A tela não mostra a diferença: `src/lib/period-fetch.ts:33-42` ignora `differenceCents`.
3. Importante. Duplicado marcado na prévia da Importar, com data no período, não aparece em "itens em período conferido" e não é gravado; a tela não oferece a liberação (`imports/application/import-entries.ts:233`, `components/importar/import-reconciled.tsx:18`).
4. Menor. No cartão a conferência soma `PLANNED` até a data (`ledger/domain/reconciliation.ts`, `countsInComparison`), e a trava o ignora: previsto em cartão com data no período muda o saldo sem aviso. O pedido exclui `PLANNED`; registrar a exceção.
5. Menor. `docs/integrations/mcp.md:125` ainda diz que a trava não é por período e que `criar_lancamento` no período é aceito.
6. Menor. Exclusão adiada recusada ao fechar a página não grava e a linha volta sem explicação; ao navegar, o diálogo abre em outra tela com "Gravar mesmo assim" sem dizer que é uma exclusão.

Validação: `tsc --noEmit` sem erros; `npm run lint` sem erros; `npm test` 261 arquivos e 3536 testes aprovados, 11 e 104 pulados; `guard:data` 195 aprovados. Testes novos: `period-lock-adversarial.test.ts`, `period-lock-maintenance.test.ts`, `app/api/period-gate-routes.test.ts`. O diálogo foi exercitado em Edge headless com harness isolado (gravar, cancelar e Esc preservam o formulário). Não verificado: Postgres real e concorrência, visual da aplicação, `next build`.

### Correções dos achados (26/12/2026)

1. A trava usa `countsInComparison` (`countsInPeriodLock`): conta comum soma só compensados; cartão soma também pendentes; `PLANNED` fora nos dois (exceção do dono, documentada). Substitui a decisão "efetivado = tudo que não é `PLANNED`". A importação usa o mesmo critério.
2. O aviso da tela traz a diferença em reais por conta.
3. A simulação lista o duplicado forçável do período com `needsForce`; a tela oferece a liberação e o conector recebe `precisaForcar`.
4. Sem mudança de código: a ressalva do cartão com `PLANNED` foi registrada em `docs/domain/reconciliacao.md`.
5. `docs/integrations/mcp.md` e `docs/domain/reconciliacao.md` atualizados.
6. Exclusão adiada recusada diz qual lançamento, no diálogo ("Excluir mesmo assim") e no erro. Não feito: aviso após fechar a página com o envio em curso, porque a resposta não chega ao navegador e não há estado persistido para isso.
7. Lista do período limitada a 100 com `reconciledPeriodTotal`; conferências do lote numa consulta; conferência durante a gravação volta na mesma lista.

A consulta `groupBy` nova não foi exercitada contra Postgres real.

