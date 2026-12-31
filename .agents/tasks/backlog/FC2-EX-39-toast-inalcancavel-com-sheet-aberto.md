---
id: FC2-EX-39
title: Toast e "Desfazer" inalcançáveis pelo leitor de tela com um sheet aberto
status: backlog
type: bug
owner: ui-design-system
depends_on: []
created_at: 2026-12-31
updated_at: 2026-12-31
affected_modules: [components-fc]
related_use_cases: []
related_adrs: [ADR-017, ADR-018]
---

# FC2-EX-39 — Toast e "Desfazer" inalcançáveis pelo leitor de tela com um sheet aberto

## Contexto
Achado da FC2-EX-37 (implementador de telas e `qa-revisor`, 2026-12-31). Fora do escopo dela porque a correção é nos primitivos de `src/components/fc/`.

## Problema
Com um `Sheet` aberto, o diálogo marca o resto da página com `aria-hidden`, e a região do toast fica dentro dessa parte escondida. Consequências no sheet "Gastos de transporte":
- o aviso de sucesso e o de erro não são anunciados;
- o botão "Desfazer" do toast não é alcançável por leitor de tela. O desfazer do lote ("Aceitar N sugestões") não tem outro caminho; o do toque único tem (tocar no chip de novo).
O toque e o mouse funcionam.

Menores, vistos na mesma conferência:
- o toast cobre por alguns segundos o título e o botão Fechar do sheet;
- depois que um item sai de "A marcar", o foco vai para o sheet, e não para o item seguinte.

## Objetivo
Toast anunciado e acionável por leitor de tela mesmo com um sheet aberto, em qualquer tela que use os dois juntos.

## Fora de escopo
- Redesenhar o toast ou o sheet.

## Critérios de aceite
- [ ] Reproduzido antes de corrigir (o registro da EX-37 não foi reproduzido pelo QA).
- [ ] Com um sheet aberto, o toast é anunciado e o botão de ação recebe foco por teclado e leitor de tela.
- [ ] Conferido com VoiceOver em iPhone real, ou registrado como pendência do dono.
- [ ] Nenhuma regressão na trava de rolagem e no foco do sheet (guardas da FC2-EX-27).

## Arquivos prováveis
- `src/components/fc/sheet.tsx`, o primitivo de toast e onde a região de toast é montada no shell.
- `src/app/(app)/hoje/_components/transport-sheet.tsx` (só para o foco do item seguinte).
