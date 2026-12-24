---
id: FC2-EX-13
titulo: Assinatura vencida casa com a cobrança real em vez de duplicar
owner: dominio-financeiro
depends_on: [FC2-EX-11]
wave: extra
related_adrs: [ADR-020, ADR-024]
estado: concluida
---

## Contexto

A sincronização do cartão promove a ocorrência de uma assinatura de `PLANNED` para `PENDING`
(`CLEARED` quando a fatura fecha) só porque a data chegou. O matching só considerava `PLANNED` (e o
confirmado por `autoConfirm`), então a cobrança real importada ou lançada depois somava. A compra no
cartão por captura ou tool nem passava pelo matching.

## Decisão do dono

O lançamento real casa com a ocorrência em vez de somar.

## Critérios de aceitação

- Importação, captura e tools: um lançamento só, fatura conta o valor real uma vez.
- Tolerância de valor e data inalterada; ambiguidade não funde; conciliado não é alterado.
- Sem migration e sem alterar dados existentes.

## Registro

- Candidatos por `isAwaitingRealCharge` (módulo `recurring`), só por dados (ver
  `docs/domain/matching-e-transferencias.md`).
- Compra à vista no cartão: `adoptOccurrence` (a compra assume a série; o previsto sai). Desfazer da
  captura trata o caso.
- Fila de revisão sugere também as ocorrências promovidas.
- Não tocado: `cards/**`, `accounts/**`, `balance.ts`, criação de compra, `docs/domain/cartoes.md`
  (a limitação registrada lá na EX-11 está resolvida por esta task e precisa ser atualizada).
- Fora: `POST /api/cards/[accountId]/purchases`, compra parcelada, ambiguidade em compra no cartão,
  duplicatas antigas e a fatura da ocorrência casada quando a data real cai em outro ciclo.
- Testes existentes: nenhum alterado em comportamento (`cartoes.test.ts` ganhou um caso e expõe
  `deps` no `setup`).

## Validação

- `npm run typecheck`: sem erros.
- `npx vitest run` (matching, imports, capture, recurring, tools, review, cards): 1168 passaram, 18
  ignorados.
- `npm run lint` e `npm run guard:data`: aprovados.
- Não executado: `next build` e conferência em banco real.
