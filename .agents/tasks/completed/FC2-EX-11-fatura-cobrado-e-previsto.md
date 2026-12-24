---
id: FC2-EX-11
titulo: Fatura do cartão separa o cobrado do previsto
owner: dominio-financeiro
depends_on: [FC2-EX-09]
wave: extra
related_adrs: [ADR-016]
estado: concluida
---

## Contexto

Na tela Cartões, a fatura aberta somava no total e no "em aberto" os lançamentos `PLANNED` de
recorrência (assinaturas ainda não cobradas).

## Critérios de aceitação

- Total e em aberto contam só o cobrado, menos os pagamentos.
- Valor à parte "Previsto até o fechamento" na tela e nas tools de cartão.
- Parcela futura de compra feita continua no total da fatura dela.
- Limite usado coerente com a FC2-EX-09; projeções de caixa continuam contando o previsto.
- Sem migration e sem alterar dados.

## Registro

- Regra única em `cards/domain/statement-split.ts`: previsto = `PLANNED`, com `seriesId`, de data
  futura. `cardUsage` usa a mesma função.
- Os resumos de fatura passam a ser calculados ao vivo dos lançamentos (`summarize`); o cache da
  fatura segue com cobrado mais previsto, lido pelas projeções e pelo rotativo de dívidas.
- Pagamento e bloqueios de fatura quitada usam só o cobrado.
- Tools: campo novo `previstoAteFechamento` nas faturas e `previsto` por lançamento em
  `detalhar_fatura`; nenhum campo renomeado ou removido.
- Testes novos: `statement-split.test.ts`, `billed-and-predicted.test.ts` e um caso em
  `cartoes.test.ts`. Nenhum teste existente alterado.
- Fora do escopo: assinatura promovida por data não é mais casada pelo matching (ver
  `docs/domain/cartoes.md`).

## Validação

- `npm run typecheck`: sem erros.
- `npx vitest run` (cards, tools, accounts, app): aprovado.
- `npm run lint` e `npm run guard:data`: aprovados.
- Não executado: `next build` e conferência visual das telas.
