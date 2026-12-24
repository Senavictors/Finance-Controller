---
id: FC2-EX-09
titulo: Limite usado do cartão zerado por ajustes importados sem fatura
owner: dominio-financeiro
depends_on: [FC2-EX-08]
wave: extra
related_adrs: [ADR-016]
estado: concluida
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

## Decisão do dono (2026-12-24)

Os ajustes são só acerto de saldo: `ADJUSTMENT` sem fatura, positivo ou negativo, sai do usado; o
estorno importado (tag `estorno`) continua abatendo. O usado conta faturas não pagas e parcelas
futuras; assinatura prevista de meses futuros não ocupa limite. Nenhum dado alterado.

## Registro

- Causa confirmada: `cardUsage` excluía só `CARD_PAYMENT` e `TRANSFER`; ajustes sem fatura entravam
  como crédito (ou dívida). Além disso, a tela Contas e as tools de contas usavam o saldo do ledger.
- `cardUsage` passou a receber os lançamentos do cartão e a calcular as faturas ao vivo.
- `getCardUsage` (cards) alimenta Cartões, `resumo_do_cartao`, o aviso de limite na compra e, pelo
  porto `cardUsage` de `accounts`, a tela/rota/tools de Contas.
- Módulo de dívidas não usa o limite usado do cartão (só o do cheque especial): sem mudança.
- Seguem pelo saldo do ledger: `position.usage` na resposta de criação de compra, o total `cardDebt`
  das contas e o aviso `CREDIT_LIMIT_EXCEEDED` do ledger.
- O "Saldo inicial" de cartão é um `ADJUSTMENT` sem fatura e, pela regra, deixa de ocupar limite.
- Testes: `card-usage.test.ts` reescrito para a nova assinatura (cenários antigos mantidos); um
  teste novo em `accounts.test.ts`.

## Validação

- `npx tsc --noEmit -p .`: sem erros.
- `npx vitest run` (cards, tools, debts, accounts, app): aprovado (828 passaram, 39 ignorados).
- `npm run lint` e `npm run guard:data`: aprovados.
- Não executado: `next build` e conferência visual das telas.

## Correção do qa-revisor (pagamento gravado como crédito)

- Crédito sem fatura com descrição de pagamento de fatura abatia o usado quando tinha a tag
  `estorno`. `cardUsage` agora aplica `isCardPaymentCredit` (mesmo critério do Flex e relatórios).
- `CardUsageTxn` ganhou `description`; as linhas já vinham do ledger com o campo.
- `REFUND_TAG` segue definida em dois lugares: unificar em `ledger/domain/tags.ts` esbarra nos guards
  (import interno do ledger é barrado, e o `ledger/index` não é puro para quem usa `reports`).
- Validação: `typecheck`, `vitest` (cards, budget, reports, accounts, ledger, imports, tools),
  `lint` e `guard:data`.
