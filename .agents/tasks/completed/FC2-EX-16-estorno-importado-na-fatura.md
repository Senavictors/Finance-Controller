---
id: FC2-EX-16
titulo: Estorno importado de cartão entra na fatura e não abate o limite usado fora dela
owner: dominio-financeiro
depends_on: [FC2-EX-09]
wave: extra
related_adrs: [ADR-016, ADR-019]
estado: concluida
---

## Contexto

A importação gravava o estorno de cartão como `ADJUSTMENT` com a tag `estorno`, sem fatura, e
`cardUsage` abatia esses estornos do limite usado para sempre, mesmo os de ciclos já pagos: o usado
ficava abaixo do real.

## Decisão do dono (2026-12-25)

- Estorno importado novo entra na fatura do ciclo da data dele; se paga, na aberta atual.
- Estornos antigos sem fatura não são vinculados nem alterados; só deixam de abater o usado.
- O estorno abate uma vez só, pela fatura.

## Critérios de aceitação

- Compra, estorno no mesmo ciclo e pagamento da diferença zeram em aberto e usado.
- Sem crédito a favor, `usado = em aberto das faturas` (parcelas futuras inclusas).
- Reimportar não muda nada; desfazer a importação devolve os valores.
- Flex continua abatendo o estorno, com ou sem fatura.

## Registro

- Novo use-case `createImportedRefund` (cards), chamado por `importEntries` pela porta
  `createRefund`; fatura e lançamento na mesma transação do ledger. Sem migration nem backfill.
- `cardUsage` deixou de contar `ADJUSTMENT` sem fatura com a tag `estorno`.
- O sync não move o estorno (só vincula o que não tem fatura); o recálculo não mexe em fatura com
  pagamento. Flex, relatórios e tools: sem mudança.
- Testes: `import-card-refund.test.ts` (novo); `card-usage.test.ts`: o caso "estorno sem fatura
  abate" foi invertido e o redundante saiu.

## Validação

- `npm run typecheck`, `npm run lint`, `npm run guard:data`: aprovados.
- `npx vitest run` (cards, imports, budget, reports, accounts, ledger, tools, guards): aprovado.
- Só um banco real valida: transação e travas do Prisma em `createImportedRefund`, a ligação em
  `imports/infra/default-deps.ts` e os números dos dados já gravados.
- Não executado: `next build`, testes de integração e conferência das telas.

## Correção após veto do QA (2026-12-25)

- Ciclo fechado sem cobrança e data futura vão para a fatura aberta; o recálculo respeita a regra.
- Estornos gravados depois das demais linhas do lote; `createRefund` obrigatório; aviso
  `CARD_NOT_CONFIGURED` para cartão sem ciclo.
- No exemplo do veto o usado correto é 200 (igual ao em aberto, com o estorno abatendo na fatura
  aberta) e 500 depois de pagar 200 e comprar 500.
- Validação: `typecheck`, `vitest` (cards, imports, budget, reports, accounts, ledger, tools,
  capture, rules), `lint`, `guard:data`. Sem `next build` e sem banco real.

## Vetos do QA e correções (2026-12-25)

- Veto 1: estorno importado em ciclo fechado sem cobrança (ou data futura) ficava em fatura
  própria e o usado divergia do em aberto. Correção: vai para a fatura aberta (seção acima).
- Veto 2: "Recalcular faturas" não era idempotente quando compra e estorno mudavam de ciclo: o
  estorno (avaliado antes, por data decrescente) ficava para trás. Correção: estornos por último,
  decidindo pelo estado já recalculado; estorno em ciclo que ficou sem cobrança vai para a aberta.
- Também: mensagem de `skipped` sem afirmar "fatura já paga", aviso sobre `issues` em
  `importar_lancamentos` e limitações em `docs/domain/cartoes.md`.
- Estado: pendente de QA.

## Ajuste (2026-12-25): desvio sempre para o ciclo corrente

- Defeito (banco de teste): com a fatura corrente paga antes do fechamento, o estorno de ciclo pago
  ia para a fatura seguinte, vazia, e o usado ficava abaixo da soma do em aberto.
- Regra: o desvio vai sempre para o ciclo corrente, por `refundStatementKey` (importação e
  recálculo). No recálculo, só esse estorno pode entrar numa fatura com pagamento.
- Testes: roteiro com e sem pagamento antecipado, data futura e recálculo em duas passadas; o caso
  "fatura atual também paga" passou a esperar o ciclo corrente.
- Validação: `typecheck`, `vitest` (cards, imports, accounts, tools), `lint` e `guard:data`.

## Parecer final do qa-revisor

APROVADO COM RESSALVAS em `bf92943` (ressalvas viraram FC2-EX-17). Roteiro repetido em banco local pelo conector: usado igual à soma do em aberto em todos os passos; invariante conferida em todos os cartões.
