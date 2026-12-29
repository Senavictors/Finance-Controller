---
id: FC2-EX-36
title: Sobras de truncamento fora das telas da FC2-EX-29
status: backlog
type: bug
owner: telas-produto
depends_on: []
created_at: 2026-12-29
updated_at: 2026-12-29
affected_modules: [importar, cartoes, contas, lancamentos, hoje, capture]
related_use_cases: []
related_adrs: [ADR-018]
---

# FC2-EX-36 — Sobras de truncamento fora das telas da FC2-EX-29

## Contexto
Sobras relatadas pelo implementador e pelo `qa-revisor` da FC2-EX-29 (2026-12-29). As regras de prioridade estão em `docs/ui/padroes-de-tela.md`: valor e data nunca truncam; título de tela nunca trunca; descrição cede.

## Problema
1. Importar: a data do histórico de lotes trunca de 320 a 412 px (`import-history.tsx`, spans com `truncate`); na seleção de conta, dois nomes longos ainda têm reticências em 320 e 360.
2. Cartões: os valores de "previsto", "parcelas" e "resta" saem maiores que o total da linha (conflito entre `fc-text-amount` e `fc-text-caption`); anterior à EX-29.
3. Contas (390 px): nos cartões com 4 ações, "Arquivar" fica sozinho na segunda linha.
4. Títulos de sheets que levam nome (ações do cartão, "Aportar em", "Comprar") ainda cortam; relato não verificado pelo QA.
5. `hoje/_components/due-row.tsx` e `capture/recent-merchants.tsx` continuam com `truncate`; conferir se cortam valor ou data.
6. Sheet de edição de lançamento: a descrição inteira só aparece acima do campo a partir de 30 caracteres (aproximação); em 320 px o `select` nativo de categoria corta "Pai › Filho".
7. `PeriodNav`: antes da hidratação o chip ativo pode aparecer fora da vista por um instante.

## Objetivo
Aplicar as mesmas regras de prioridade ao que ficou fora da FC2-EX-29.

## Fora de escopo
Desktop (FC2-EX-32); foco visível (FC2-EX-28).

## Critérios de aceitação
- [ ] CA-01: cada item reproduzido ou descartado, com medição em 320, 360, 390 e 412 px.
- [ ] CA-02: nenhuma data ou valor truncado em Importar; hierarquia de tamanho dos valores de Cartões coerente.
- [ ] CA-03: 390 px e 1280 px com "antes" e "depois" registrados.
- [ ] CA-04: nenhuma rolagem lateral nova.
- [ ] CA-05: `npm run lint`, `npm test`, `npx next build` passam.

## Regras de negócio
- RN-01: só tokens `--fc-*` e primitivos (ADR-018).

## Impacto técnico
### Frontend
Telas e componentes citados.
### Backend
Nenhum.
### Banco de dados
Nenhum.

## Estratégia de testes
- [ ] Manual: ambiente sintético (`docs/ui/testadores.md`), medição por script.

## Riscos e rollback
Baixo; reverter o commit.

## Registro de execução
### Alterações realizadas
### Arquivos principais
### Decisões
### Divergências
### Pendências

## Validação
Comandos e resultados.
