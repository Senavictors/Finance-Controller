---
id: FC2-EX-05
title: Correções do QA da leva 1
status: completed
type: fix
owner: dominio-financeiro
created_at: 2026-12-24
updated_at: 2026-12-24
affected_modules: [rules, reports, capture, recurring, matching, tools, app/hoje]
related_use_cases: [undoCapture, matchIncomingTransaction, applyMatch, applyTransferSuggestion]
related_adrs: [ADR-019, ADR-020, ADR-024]
---

# FC2-EX-05 — Correções do QA da leva 1

## Contexto
O QA apontou sete defeitos nas entregas FC2-F3-04, F4-03, F4-04 e F6-03.

## Objetivo
Corrigir os sete defeitos, cada um com teste.

## Fora de escopo
Schema, módulo `ledger`, importação de arquivo, telas além da Hoje e orçamento.

## Critérios de aceitação
- Regex de regra com `?` aninhado ou em cadeia é recusada.
- Estorno de cartão abate o gasto nos relatórios.
- Captura que confirmou um previsto pode ser desfeita dentro de 10 minutos.
- `autoConfirm` seguido do lançamento real não duplica a despesa.
- Erro na engine Disponível não derruba a Hoje.
- Categoria de regra não sobrescreve a do previsto.
- Casamento manual é destrutivo; transferência recusa cartão.

## Registro de execução
### Alterações realizadas
- `rules/domain/regex-safety.ts`: `?` conta como quantificador; orçamento de 5 pontos de escolha e no máximo 2 quantificadores abertos (antes 3: `a*a*a*b` levava 6 s sobre 300 caracteres). Os limites de padrão (200) e de texto (300) já existiam e foram mantidos.
- `reports/domain`: `isRefund` inclui `INCOME` positivo em conta `CREDIT_CARD`; `analyze` usa a mesma regra e não o conta como renda.
- `capture/application/undo-capture.ts`: previsto absorvido mede o prazo pelo `updatedAt`.
- `recurring/application`: `isUnlinkedAutoConfirmed`; o matching e o `applyMatch` aceitam o confirmado automático como alvo, mantendo a `occurrenceKey`; categoria `RULE` não vence a do previsto.
- `matching/application/aplicar-sugestao.ts`: recusa cartão em qualquer ponta da transferência.
- `tools/domains/conciliacao.ts`: `destructive: true` e aviso sobre o valor.
- `app/(app)/hoje/page.tsx`: falha do Disponível mostra `Banner` no lugar do painel.

### Decisões
- Confirmado automático ainda não vinculado = série com `autoConfirm`, `CLEARED`, `source RECURRING`, sem `importHash` e sem `userLocked`. Casamento e edição manual sempre deixam um dos dois, então não houve migration.

### Divergências
- A recusa de cartão fica no use-case de matching, não na tool, para valer também fora do conector.

### Pendências
- Confirmado automático editado pelo dono não é substituído: o lançamento real entra separado.
- O confirmado substituído continua `NEEDS_REVIEW` (o ledger não edita `review`).
- Desfazer uma captura que absorveu um confirmado automático o devolve como `PLANNED` com o valor capturado; o job diário volta a confirmá-lo.
- O prazo de desfazer do absorvido reinicia se a linha for alterada depois.
- A recusa de regex é heurística: um padrão aceito no limite ainda pode levar perto de 1 s.

## Validação
- `npx tsc --noEmit -p .`, `npx eslint src/server "src/app/(app)/hoje"`, `npx vitest run src/server "src/app/(app)/hoje"`, `npm run guard:data`.
- `next build` não executado.
