---
estado: real
fonte: src/server/modules/reports/ (task FC2-EX-01); decisão em ADR-033
ultima-revisao: FC2-EX-08 2026-12-24
---

# Relatórios e diagnóstico

`analyze(txns, { from, to })` é puro: recebe lançamentos e devolve o relatório usado pelas telas Hoje, Lançamentos e Mais > Análise e pela tool `resumo_financeiro`.

## O que conta
- Gasto: `EXPENSE`, `FEE`, `INTEREST`; ajuste com a tag `estorno` abate. `excludeFromBudget`, transferências e pagamento de fatura ficam de fora.
- Renda: `INCOME`.
- Realizado: `CLEARED`, `RECONCILED` e `PENDING`. `PLANNED` aparece só em `upcoming`.
- Categoria: soma na raiz, com as filhas em `children`.
- Estabelecimento: `merchantName` tira prefixos do banco ("Compra no débito - ...") e junta grafias da mesma marca.

## Diagnóstico (`buildInsights`)
Regras explícitas, sem IA, ordenadas por gravidade: déficit ou sobra do período; meses no vermelho; meses acima de 150% do mês típico (mediana); tendência dos últimos 3 meses (±25%/20%); maior categoria (≥ 20%); desejos acima de 30% da renda; dívidas ≥ 8% da renda; gastos pequenos e repetidos (≥ 10 vezes, até R$ 50 em média); crédito ≥ 35% dos gastos; renda concentrada (≥ 70% em uma fonte).

## Relatórios por visão (FC2-F6-03)

Funções puras em `reports/domain/`, compostas por `statements-service.ts` (tela) e pelas tools `relatorio_fluxo_de_caixa`, `relatorio_must_need_want` e `relatorio_juros_pagos`. Períodos em `period-options.ts`: meses de calendário (não o ciclo de renda).

- **Caixa** (`cashflow.ts`): só `CLEARED`/`RECONCILED` em `CHECKING`, `SAVINGS`, `WALLET` e `BUSINESS`; `INCOME`, `EXPENSE`, `FEE`, `INTEREST`, `CARD_PAYMENT` e estorno positivo. Compra no cartão, transferência, ajuste de saldo e conta de investimento ficam de fora. `excludeFromBudget` não se aplica ao caixa. `cumulative` soma os resultados do período; não é saldo.
- **Consumo** (`nature-split.ts`, `by-category.ts`): `EXPENSE` e estornos pela data, inclusive cartão e parcelas; sem `FEE`, `INTEREST`, `excludeFromBudget` e `PLANNED` (`PENDING` entra). Natureza da categoria, herdada da raiz. A do estabelecimento não é considerada.
- **Juros pagos** (`interest-paid.ts`): `INTEREST`, `FEE` e categorias `juros-encargos`, `iof`, `tarifas-bancarias`, `anuidade-cartao`, `multas-atrasos`, efetivados (no cartão, também `PENDING`), despesas sem essas categorias cuja descrição indica encargo (`charge-description.ts`: juros, encargos, mora, saldo devedor, IOF, tarifa, anuidade, multa), mais `interestCents` das parcelas pagas, pela data do pagamento. Origens: empréstimos, cartão, cheque especial e mora, IOF, tarifas e anuidade, multas.

Este relatório difere de `analyze` (Análise), que soma juros e tarifas no gasto e inclui o consumo por natureza deles.
