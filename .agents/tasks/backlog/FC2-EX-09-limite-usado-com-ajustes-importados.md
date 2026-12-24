---
id: FC2-EX-09
titulo: Limite usado do cartão zerado por ajustes importados sem fatura
owner: dominio-financeiro
depends_on: [FC2-EX-08]
wave: extra
related_adrs: [ADR-016]
estado: backlog
---

## Contexto

A reverificação da auditoria visual (docs/ui/auditoria-visual.md) mostrou que o limite "usado" segue
zerado em Cartões e em Contas mesmo com faturas em aberto. Causa apontada pelo qa-revisor: lançamentos
`ADJUSTMENT` positivos, sem fatura, de origem importação, entram como crédito pendente em
`src/server/modules/cards/domain/card-usage.ts` e anulam a dívida. O filtro só exclui `CARD_PAYMENT`
e `TRANSFER`.

## Decisão pendente do dono

Os ajustes representam a quitação real das faturas antigas?

- Se sim: as faturas "em aberto" e a projeção é que estão erradas (marcar como pagas).
- Se não: excluir ajuste positivo sem fatura do cálculo do usado.

## Critérios de aceitação

- Teste de domínio: fatura em aberto mais ajuste positivo sem fatura.
- Tela Cartões, tela Contas, módulo de dívidas, aviso de limite na compra e a tool `resumo_do_cartao`
  mostram o mesmo número.
- Pagamento importado sem vínculo com fatura tratado de forma explícita.
