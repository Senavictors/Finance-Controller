---
id: FC2-EX-23
title: Par de devolução de empresa sem depender do prefixo do banco
status: completed
type: feature
owner: dominio-financeiro
created_at: 2026-12-27
updated_at: 2026-12-27
affected_modules: [ledger, reports, tools]
related_use_cases: [suggestRefundLinks, applyRefundLinks]
related_adrs: [ADR-025, ADR-033]
---

# FC2-EX-23 — Par de empresa sem prefixo

## Contexto

A origem do reembolso por Pix era lida pelo começo da descrição, que só um banco usa. Com apenas o nome da empresa, o reembolso ficava `indefinido` e nunca recebia sugestão.

## Pedido do dono

"Para os próximos, sugira o par quando for empresa, com mesma conta, valor e dia, sem depender do prefixo do Nubank."

## Critérios de aceitação

- [x] `indefinido` com um único gasto da mesma conta, valor, dia e contraparte entra em `reembolsosDeEmpresa` (`mesma-contraparte-mesmo-dia`).
- [x] Zero ou vários gastos, outra conta, outro dia ou outra contraparte: só listado.
- [x] `pessoa` nunca recebe sugestão; `empresa` com prefixo não mudou.
- [x] Um gasto não se repete entre as sugestões; gasto já devolvido por inteiro não entra.
- [x] Nada é gravado sem `pares`; `dryRun` continua `true` por padrão.

## Registro de execução

- `sameCounterparty` e `suggestSameDayPairs` em `reports/domain/refund-match.ts`; composição em `ledger/application/refund-links.ts`.
- Mesma contraparte: nome sem acento, caixa, pontuação, começo do banco e terminação societária, até o primeiro " - ". O nome inteiro do reembolso é o nome do gasto ou aparece nele em palavras inteiras seguidas (5 caracteres ou mais). O critério de primeiro termo foi descartado porque nomes diferentes começam igual.
- `applyRefundLinks` recusava todo reembolso sem prefixo, inclusive em `pares`. Passou a aceitar o `indefinido` só no par que a rotina sugere (ou já gravado, para poder repetir).
- Descrições das duas tools, `docs/domain/ledger.md` e `docs/integrations/mcp.md` atualizados. Sem mudança de schema.

## Limites conhecidos

- Nome abreviado ou cortado de forma diferente entre o gasto e o reembolso não gera sugestão.
- O nome do gasto precisa vir antes do primeiro " - " (depois do começo do banco).
- Pessoa cuja descrição não traz o prefixo não se distingue de empresa; o par só grava com aprovação.
- Não verificado em Postgres real nem com extrato real.

## Validação

- `npm run lint`: sem erros nem avisos.
- `npm run typecheck`: sem erros.
- `npm test -- --maxWorkers=4`: 279 arquivos passaram e 11 pulados; 3805 testes passaram e 104 pulados.
- `prettier --check` nos arquivos alterados: sem diferenças.
- `npm run guard:data`: passou.
- `next build` não foi rodado.

## Parecer do QA

**APROVADO COM RESSALVAS** (revisão de `f27bed3`).

| Critério | Situação | Evidência |
| --- | --- | --- |
| `indefinido` com um único gasto vira `mesma-contraparte-mesmo-dia` | atendido | `refund-match.ts:300`; `refund-paths.test.ts` |
| Zero ou vários gastos, outra conta, dia ou contraparte: só listado | atendido | `refund-paths.test.ts`, `refund-same-day-qa.test.ts` |
| `pessoa` sem sugestão; `empresa` com prefixo inalterada | atendido | `refund-links.ts:627`; `suggestCompanyPairs` não mudou |
| Um gasto não se repete; devolvido por inteiro não entra | atendido, com a ressalva 1 | `refund-links.ts:702` |
| Nada grava sem `pairs`; `dryRun` padrão `true` | atendido | `refund-links.ts:765`, `estornos.test.ts` |

Achados (nenhum bloqueante):

1. Importante. `refund-links.ts:693`: gasto disputado por dois reembolsos com prefixo (`gasto-disputado`) não entra em `taken`; um terceiro, sem prefixo, recebe o mesmo gasto como par. Reprodução: um gasto "Pix enviado - SINTETICO APP", dois "Reembolso recebido pelo Pix - SINTETICO APP" e um "SINTETICO APP", todos da mesma conta, valor e dia. Os dois primeiros saem em `duvidosos` e o terceiro em `reembolsosDeEmpresa`.
2. Menor. `refund-match.ts:287-300`: nome de uma palavra (inclusive o que sobra ao tirar "ME" ou "SA") casa com nome maior que começa igual: "SINTETICO LTDA" e "SINTETICO MERCADO". Segue a regra escrita, mas contraria a intenção registrada sobre primeiro termo.
3. Menor. `refund-match.ts:257-259`: começos fora da lista viram o nome. "Compra no débito via NuPay - A" casa com "Compra no débito via NuPay - B"; "Reembolso recebido" vira "recebido" e casa com "Pagamento recebido". Exige reembolso escrito assim.
4. Menor. O nome vai até o primeiro " - ": "SINTETICO - Loja A" casa com "SINTETICO - Loja B".

Todos ficam contidos porque a sugestão só grava com o par aprovado. Não verificado em Postgres real; `next build` não foi rodado.

Validação do QA: `npm run lint` e `npm run typecheck` sem erros; `npm test -- --maxWorkers=4` com 280 arquivos e 3822 testes passando (11 arquivos e 104 testes pulados); `npm run guard:data` passou; Prettier sem diferenças nos arquivos da task (`format:check` geral acusa 20 arquivos que esta task não alterou).

## Correções pós-QA

- Achado 1: candidato de qualquer item duvidoso (inclusive `gasto-disputado`) não é oferecido como par, nem pela sugestão com prefixo nem pela de mesma contraparte; o reembolso que só teria esse gasto fica apenas em `reembolsosALigar`.
- Achado 2: nome de uma só palavra só casa por igualdade.
- Achado 3: "reembolso recebido", "estorno recebido", "devolução recebida" e "pagamento recebido" são começo de banco. Outros começos não reconhecidos (como "compra no débito via NuPay") continuam sem tratamento.
- Achado 4: quando os dois lados têm trecho seguinte sem número e eles diferem, não casam. Efeito colateral: nomes de instituição diferentes nesse trecho também impedem a sugestão.
- Consequência do achado 2: nome de uma palavra com complemento no gasto ("SINTETICOAPP" e "Sinteticoapp *viagem") deixou de casar; o teste correspondente passou a esperar `false`.
