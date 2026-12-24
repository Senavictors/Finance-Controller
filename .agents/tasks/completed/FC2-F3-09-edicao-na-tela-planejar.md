---
id: FC2-F3-09
title: Edição pela tela Planejar (recorrências, metas e linhas de orçamento)
status: completed
type: feature
phase: F3
wave: 3
owner: telas-produto
depends_on: [FC2-F3-05]
created_at: 2026-12-24
updated_at: 2026-12-24
affected_modules: [app-planejar, components-planejar]
related_use_cases: []
related_adrs: [ADR-018, ADR-020, ADR-022, ADR-025]
---

# FC2-F3-09 — Edição pela tela Planejar

## Contexto
A FC2-F3-05 entregou a tela com leitura e criação. Editar, desativar, arquivar e afins existiam só nas rotas e no conector. Sem criar linha FIXA pela tela, parcela de empréstimo e DAS pagos seguiam contando no gasto flex.

## Objetivo
Levar essas ações à tela, em sheets dos primitivos `fc`, sem regra de negócio nem Prisma na página.

## Critérios de aceitação
- [x] CA-01: editar, desativar (com confirmação) e reativar série.
- [x] CA-02: editar e arquivar (com confirmação) meta, reordenar prioridades, converter desejo em compra.
- [x] CA-03: criar, editar e remover (com confirmação) linhas FIXA, NÃO MENSAL e vigiadas, com categoria.
- [x] CA-04: definir flex, colchão e renda esperada.
- [x] CA-05: botão bloqueado no envio, erro na sheet, dados recarregados após sucesso.
- [ ] CA-06: 430 px sem rolagem horizontal, alvos de 44 px e fluxo das sheets conferidos em navegador.

## Registro de execução
### Alterações realizadas
- `page.tsx` lê também `listSeries` e `getBudgetCycle`; falha vira lista vazia ou estado de erro.
- Componentes novos em `src/components/planejar/`: `confirm-sheet`, `form-kit`, `goal-patch`, `line-sheet`, `lines-section`; formulários de recorrência e meta reaproveitados na edição.
- Edição envia só o que mudou; RRULE que o formulário não representa é preservada.

### Decisões
- Watchlist é a linha FLEX com categoria: a mesma sheet de linha edita e remove.
- Arquivar meta e comprar desejo sem Desfazer (não há rota que reverta).
- Mutações chamam as rotas existentes, como na FC2-F3-05.

### Pendências
- Desarquivar meta e desfazer compra de desejo dependem de use-case novo.
- Linha FIXA não entra na alocação (decisão da FC2-F3-05): gasto fixo sem série, parcela ou DAS não aparece como compromisso.
- Fora: retirada, aporte com transferência, tolerâncias e data final da série.

## Validação
- `npx tsc --noEmit -p .` e `npx eslint "src/app/(app)/planejar" src/components`: sem erros.
- `npx vitest run "src/app/(app)/planejar" src/components`: 19 arquivos, 197 testes passaram.
- `npm run guard:data` e `npx vitest run tests/guards` (195 testes): passaram.
- `next build` não rodado (instrução da task). Sem conferência em navegador; sheets testadas só por renderização estática.

## Handoff
Não se aplica.
