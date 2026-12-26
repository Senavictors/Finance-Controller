---
id: FC2-EX-18
titulo: Tarifa e juros em cartão pelo conector, com fatura vinculada
owner: dominio-financeiro
depends_on: [FC2-EX-14]
wave: extra
related_adrs: [ADR-016, ADR-025]
estado: backlog
---

## Contexto

`criar_lancamento` recusa conta de cartão, inclusive tarifa (`fee`) e juros (`interest`), que a rota
`POST /api/transactions` aceita. Hoje a cobrança entra por `criar_compra_no_cartao`, como compra: o
tipo fica `EXPENSE` e não aparece no relatório de juros pagos.

## Critérios de aceitação

- Uma tool lança tarifa ou juros em cartão com o tipo correto, já vinculado à fatura do ciclo da
  data, na mesma transação do ledger (regra em `cards/application`).
- Fatura do ciclo já paga segue um critério decidido e documentado.
- Entra uma vez no total, no em aberto e no limite usado; aparece no relatório de juros pagos.
- Aceita `clientRequestId`; testes com dados sintéticos; `docs/integrations/mcp.md` atualizado.
