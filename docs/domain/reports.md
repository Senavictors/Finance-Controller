---
estado: real
fonte: src/server/modules/reports/ (task FC2-EX-01); decisão em ADR-033
ultima-revisao: FC2-EX-01 2026-12-23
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
