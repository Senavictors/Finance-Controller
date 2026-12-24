---
id: FC2-EX-12
titulo: Dívida inicial de cartão novo ocupa limite e é quitada pela fatura
owner: dominio-financeiro
depends_on: [FC2-EX-09, FC2-EX-11]
wave: extra
related_adrs: [ADR-019, ADR-025]
estado: concluida
---

## Contexto

O saldo inicial de cartão era um `ADJUSTMENT` sem fatura: desde a FC2-EX-09 não ocupava limite e
nenhuma fatura o quitava.

## Decisão do dono

Opção A: a dívida inicial marcada entra na fatura aberta como "Saldo anterior". Acertos antigos sem
marca continuam fora do usado; nenhum dado alterado (sem migration, sem backfill).

## Critérios de aceitação

- Cartão novo com dívida: total, em aberto e limite usado iguais a ela; gasto do mês zero; saldo
  contado uma vez.
- Pagar a fatura zera o em aberto e libera o limite.
- Ajustes antigos sem marca não mudam o usado.
- A tag reservada não entra por edição.
- A compra devolve o mesmo uso de `cardUsage`.

## Registro

- Marca: tag `saldo-inicial` (`ledger/domain/tags.ts`), posta só por `openingDebt` no
  `createTransaction`; `normalizeTags` a descarta e a edição a preserva.
- `recordOpeningDebt` (cards) cria a fatura e o lançamento na unit of work da conta, pelo porto
  `cardOpeningDebt` de `accounts`. Data de outro ciclo ou futura vira hoje.
- `withCardUsage` refaz uso e aviso na resposta da compra; a criação de conta refaz o aviso.
- O ledger segue derivando `usage` do saldo: levar `cardUsage` para dentro dele exigiria ler todos
  os lançamentos do cartão a cada mutação. Fica fora.
- Conta com dívida inicial não muda de tipo (a fatura ficaria órfã).
- Cartões: aviso de duplicação no formulário e em `criar_conta`; rótulo "Dívida em cartões".
  `cardDebt` não mudou.
- Teste novo: `cards/application/opening-debt.test.ts`. Testes existentes sem mudança.

## Validação

- `npm run typecheck`: sem erros.
- `npx vitest run` (cards, accounts, ledger, budget, reports, tools, app): 1181 passaram, 79
  ignorados.
- `npm run lint` e `npm run guard:data`: aprovados.
- Não executado: `next build` e conferência visual das telas.
