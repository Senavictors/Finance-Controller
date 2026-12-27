---
id: FC2-EX-22
title: Selos de estorno e reembolso, gasto estornado e rotina de vínculo
status: completed
type: feature
owner: api-servidor
created_at: 2026-12-27
updated_at: 2026-12-27
affected_modules: [ledger, reports, budget, cards, tools, review, ui]
related_use_cases: [linkRefund, unlinkRefund, suggestRefundLinks, applyRefundLinks, listRefundTargets]
related_adrs: [ADR-018, ADR-019, ADR-025, ADR-033]
---

# FC2-EX-22 — Selos de estorno e vínculo

## Contexto

O estorno aparecia em verde com "+", como renda, e o gasto devolvido aparecia como gasto comum.

## Critérios de aceitação (pedido do dono)

- [x] Selo "Estorno" ou "Reembolso" com ícone de devolução e cor própria, na lista.
- [x] Filtro de entradas separa "Renda" de "Estornos e reembolsos"; estorno não soma como renda.
- [x] Gasto ligado mostra "Estornado" (valor riscado) ou "Estornado em parte" (quanto voltou e ficou).
- [x] Detalhe mostra o outro lado do vínculo; dá para vincular e desvincular.
- [x] Rotina sugere pares, simula antes de gravar e não liga reembolso.
- [x] Mesmo vínculo da FC2-EX-20 (`refundOfId`), sem migration.
- [x] Em lançamento conferido grava só o vínculo.
- [ ] Selo "Estornado" na tela Cartões (ver limites).

## Registro de execução

- Regra única em `reports/domain/refund.ts`; pares em `reports/domain/refund-match.ts`; use-cases em `ledger/application/refund-links.ts`.
- Quatro tools em `tools/domains/estornos.ts` e campos novos em listar, detalhar, resumo, fluxo de caixa e revisão.
- Rota `/api/transactions/[id]/refund-link` (com sessão) e painel no detalhe do lançamento.
- Totais revistos: análise, listar e resumo deixam de contar `INCOME` vinculado como renda; Flex não abate estorno de tarifa ou juros nem abate duas vezes; "Entradas" virou "Renda" em Lançamentos, Hoje e Análise; fluxo de caixa mantém "entrou" e separa a parcela de estornos; renda MEI já exigia `refundOfId` nulo.
- O teto do estorno de cartão passa a considerar qualquer estorno já ligado à compra.
- `detalhar_lancamento.estornoDe` continua sendo o id; o objeto do gasto vai em `gastoOriginal`, para não mudar o contrato.

## Limites conhecidos

- A tela Cartões dá cor e rótulo ao estorno, mas não marca a compra como estornada.
- Reembolso é decidido pelas tags `estorno` e `pix`.
- Reduzir o valor de um gasto abaixo do já estornado não é bloqueado.
- Desconto de antecipação de parcela não tem selo nem vínculo manual.
- Ligar a um gasto fora do orçamento tira o estorno da lista padrão, como o gasto.
- Não verificado em navegador, celular nem banco real.

## Validação

- `npm run test -- --maxWorkers=4`: 274 arquivos passaram e 11 pulados; 3689 testes passaram e 104 pulados. Uma rodada anterior sem o limite teve dois erros de inicialização de worker (`Timeout starting forks runner`), sem teste falho.
- `npm run typecheck`: sem erros.
- `npm run lint`: sem erros nem avisos.
- `npm run guard:data`: 4 arquivos, 195 testes passaram.
- `format:check` e `next build` não foram rodados.
