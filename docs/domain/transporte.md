---
estado: real
fonte: src/server/modules/transport/ (domain, application, infra); task FC2-EX-37; ADR-034; ADR-022; ADR-025; ADR-029
ultima-revisao: 2026-12-31
---

# Transporte: teto do ciclo, por dia presencial e finalidade

Responde a três perguntas do ciclo: quanto já foi gasto com transporte e quanto sobra do teto, quanto dá para gastar por dia presencial até o fim e quanto cada dia presencial tem custado. Exemplos nesta página são fictícios. Centavos inteiros; datas `YYYY-MM-DD`; `today` é o dia de São Paulo (`calendarDayInZone`) e é sempre parâmetro.

## Finalidade

Fica nas tags do lançamento (ADR-034): `trabalho` e `pessoal`; `lazer` é lida como `pessoal`. A comparação ignora maiúsculas e espaços nas pontas. Sem nenhuma, ou com as duas finalidades, o gasto está "a marcar" (`null`). Marcar grava só a tag escolhida e tira as outras de finalidade; as demais tags ficam. Marcar com `null` limpa.

## O que entra

- **Transporte**: a categoria de chave `transporte` e as descendentes, inclusive arquivadas. Subcategoria com linha própria em outro balde (por exemplo IPVA em `NON_MONTHLY`) fica de fora, pela regra de `categoryBuckets`.
- **Gasto**: as mesmas linhas e a mesma conversão do [Flex](flex.md) (`listCycleTransactions` e `toFlexTxs`). Só despesa realizada, dentro do orçamento e do ciclo, com devoluções abatidas. Com a linha `FLEX`, o total é o mesmo de `getFlex().watch`.
- **Teto**: a linha do ciclo na própria categoria `transporte` (`cyclePlannedCents`), inclusive herdada. Sem linha ou com zero não há teto; linha só em subcategoria não vira teto.

## Estornos

- A parte ligada herda a finalidade do gasto original e abate o `netCents` dele (gasto de outro ciclo: ver abaixo). Gasto devolvido por inteiro sai da lista.
- A sobra, e o estorno sem vínculo, usam as próprias tags e aparecem na lista com valor negativo.
- Devolução neste ciclo de gasto de outro ciclo: se o original tem finalidade, a parte ligada a herda, sem item na lista. Se não tem (ou tem as duas), ela vira um item marcável com o id da devolução, somado à sobra se houver, e vale a finalidade marcada na devolução.

## Dias presenciais

Regras de renda ativas com `perDayCents > 0` cuja vigência cruza o ciclo; `presentialDays` no ciclo inteiro (dias da semana, feriados, folgas e ajustes). A vigência só decide se a regra entra (ADR-029). Várias regras unem as datas. Sem regra, `days` é `null`, sem valor por dia e sem sugestão.

## Fórmulas

```text
spent      = Σ gasto de transporte do ciclo
remaining  = teto − spent                                   (pode ser negativo)
base       = teto − (spent − gasto de hoje)    se hoje é presencial
             teto − spent                      se não é
por dia    = floor(max(0, base) / dias que faltam)          (hoje conta se for presencial)
média      = floor(trabalho antes de hoje / dias presenciais antes de hoje)
cabem      = min(dias que faltam, floor(max(0, base) / média))
status     = OK, WARN a partir de 80%, OVER a partir de 100%
```

A conta por dia supõe que o resto do teto vai só para o trabalho.

- `null` sem teto (`remaining`, `status`, por dia, cabem), sem regra (por dia, média, cabem) ou sem dias que faltam (por dia). A média é `null` sem dias passados ou sem gasto de trabalho positivo. Se a média arredondar para zero, `cabem` é `null`.
- Na média, o gasto vale na data do gasto e já líquido: um estorno posterior tira o valor dela. A parte de devolução de gasto de outro ciclo vale na data da devolução.
- `isPartial`: há item a marcar com data antes de hoje. `pendingCount`: itens a marcar.
- **Sugestão**: data presencial sugere `trabalho`, as outras `pessoal`. Nada é gravado nem entra na média sem confirmação.

## Marcar

`markTransportPurpose` recebe de 1 a 100 itens sem id repetido e roda numa única `runInTransaction`, em ordem de id. Cada lançamento precisa ser do usuário e estar na árvore `transporte`, ou ser devolução ligada a um gasto dela; um id inválido derruba o lote. Quem já está na finalidade pedida não é regravado. Só as tags mudam (também em conciliado e em compra no cartão), como edição do usuário (`userLocked.tags`). `changed[].previous` serve para desfazer.

## Como chamar

`getTransportDeps()` de `@/server/modules/transport/infra/default-deps`; funções e tipos de `@/server/modules/transport`.

| Chamada | Resultado |
| --- | --- |
| `getTransportOverview(userId, { today }, deps)` | `TransportOverview` |
| `markTransportPurpose(userId, { items: [{ id, purpose }] }, deps)` | `{ changed: [{ id, previous }] }` |
| `computeTransportOverview(input)` | a mesma visão, pura |
| `purposeOf(tags)`, `withPurpose(tags, purpose)` | leitura e escrita da finalidade |

Erros (`TransportError`, mensagem em português): `TRANSPORT_INVALID_INPUT`, `TRANSPORT_TXN_NOT_FOUND`, `TRANSPORT_NOT_TRANSPORT`.

## Limites conhecidos

- O ledger guarda o dia, sem hora: não há ida e volta nem "quantas corridas cabem".
- Ao marcar, vale a árvore `transporte` inteira: os baldes dependem do ciclo, e marcar uma subcategoria fora do transporte do ciclo só grava a tag, sem efeito nos números.
- Uma edição de tags do mesmo lançamento entre a leitura e a gravação da marcação é sobrescrita (usuário único).
