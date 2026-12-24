---
id: FC2-EX-08
title: Correções da auditoria visual
status: completed
type: fix
owner: telas-produto
created_at: 2026-12-24
updated_at: 2026-12-24
affected_modules: [cards, reports, privacy, app/cartoes, app/hoje, app/lancamentos, app/mais, planejar, insights]
related_use_cases: [getCardSummary, getCardOverview, getStatements]
related_adrs: [ADR-018]
---

# FC2-EX-08 — Correções da auditoria visual

## Contexto
A auditoria visual (`docs/ui/auditoria-visual.md`) apontou defeitos nas telas. Esta task cobre a parte B; contraste, sheet, primitivos e navegação do desktop ficaram com outro agente.

## Objetivo
Corrigir os achados de limite usado, juros nos relatórios, privacidade, pagamento de fatura, Planejar sem flex, cores de categoria, alvos e quebras e colunas no desktop.

## Fora de escopo
Schema, contratos de tools, `components/fc` (exceto `privacy/mask.ts`, pedido no item 3), `components/shell`, `tokens.css`, `template.tsx`.

## Critérios de aceitação
- Cartão com faturas em aberto não mostra usado zerado.
- Encargos reconhecidos pela descrição entram em juros pagos.
- Modo privacidade oculta valores sem `R$`, sem mascarar datas, parcelas e horários.
- Erro de saldo no pagamento só depois da escolha do usuário.

## Registro de execução
### Alterações realizadas
- `cards/domain/card-usage.ts`: usado pela dívida em aberto; `getCardSummary` passa a usá-lo (tela e tool).
- `reports/domain/charge-description.ts` e `interest-paid.ts`: encargo reconhecido pela descrição; `by-category.ts` devolve `colorKey`.
- `fc/privacy/mask.ts`: números no formato monetário; `Sensitive` em vencimentos e Inbox.
- Pagamento: conta que cobre o valor pré-selecionada; texto neutro.
- Planejar sem flex: barras pela parte no total gasto; botão e sheet com o mesmo rótulo.
- `categoryColorKey` em Hoje, Análise e Relatórios.
- Chips com alvo mínimo, chips de Relatórios em rolagem, ações de conta em grade, título em duas linhas, margem e legenda no gráfico de caixa.
- Desktop: Hoje, Planejar e Cartões em colunas balanceadas (CSS `columns`).

### Decisões
- Causa do usado zerado: era o saldo da conta (ledger), e pagamentos sem as compras correspondentes anulavam a dívida. Estorno que deixa fatura negativa abate as outras; pagamento a mais não.

### Pendências
- O módulo de dívidas e o aviso de limite na compra ainda usam o saldo do ledger.
- Pagamento importado e não vinculado a fatura não abate a fatura nem o usado.
- Conferência em navegador: desktop, gráfico, alvos e quebras.

## Validação
- `npx tsc --noEmit -p .`, `npx eslint src`, `npx vitest run src/app src/components src/server/modules/cards src/server/modules/reports src/lib`, `npm run guard:data`.
- `next build` não executado.
