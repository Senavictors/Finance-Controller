---
id: FC2-EX-17
titulo: Estorno importado: mover entre faturas e destino mais próximo
owner: dominio-financeiro
depends_on: [FC2-EX-16]
wave: extra
related_adrs: [ADR-016]
estado: backlog
---

## Contexto

Ressalvas do qa-revisor na FC2-EX-16 (aprovada com ressalvas em `bf92943`).

## Critérios de aceitação

- `mover_lancamento_de_fatura` aceita o estorno importado (`ADJUSTMENT` com a tag de estorno), hoje
  recusado em `cards/application/move-transaction-to-statement.ts`.
- Estorno de ciclo fechado e vazio vai para a primeira fatura seguinte com cobrança em aberto, e não
  direto para a do ciclo corrente (mesma regra na importação e no recálculo).
- Critério único de "fatura indisponível" entre importação (`paidOut`) e recálculo (`paid > 0`).
- Teste: mudança de fechamento não deixa estorno em fatura posterior ao ciclo corrente.
- Sobra de crédito em fatura paga que fecha sem compras: decidir com o dono se passa para a seguinte.
- Tela de dívidas usa o mesmo limite usado de Cartões e Contas.
