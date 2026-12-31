---
id: ADR-035
title: Limites separados no ciclo sobre o Flex
status: accepted
date: 2026-12-31
deciders: [dono do produto]
related_tasks: [FC2-EX-38]
---

# ADR-035 — Limites separados no ciclo sobre o Flex

## Contexto
O ADR-022 entrega um número só, o do Flex: um gasto de lazer diminui o mesmo "posso gastar" usado para decidir uma corrida. Ele previa revisão se o dono pedisse envelopes, e este é o pedido. O dono quer que cada limite responda por si, sem a disciplina de um orçamento por envelopes.

Este ADR **complementa** o ADR-022. Os três baldes, a sugestão do Flex, o que conta como gasto e a conta do Flex e do Disponível continuam valendo; o texto do ADR-022 não muda.

## Decisão
1. **Limites separados**, derivados das linhas `FLEX` com categoria e valor, **sem rolar sobra ou estouro entre ciclos** e **sem obrigar a distribuir cada real** do Flex.
2. **A sobra vira um limite calculado.** "Lazer e outros" vale o Flex menos os limites principais. Não é linha gravada: assim os limites sempre fecham com o Flex e nada precisa ser cadastrado.
3. **Subcategoria com linha própria é um limite dentro do limite da mãe.** O gasto em Restaurantes continua contando em Comida fora e também no sublimite de Restaurantes. **Não se desconta da mãe**: descontar mudaria o gasto de linhas que já existem, apagaria avisos de 80% e 100% que hoje aparecem, recalcularia ciclos passados (eles são lidos na hora, não guardados) e faria uma linha numa subcategoria de transporte esvaziar o total de Transporte. O que se corrige é a soma: o valor do sublimite não entra de novo no total reservado.
4. **Sem teto de categorias vigiadas.** O ADR-022 (item 3) falava em até 5 watchlists; o código não aplica esse teto e ele deixa de valer. Toda linha `FLEX` com categoria e valor é um limite.

As regras completas (RN-01 a RN-12) estão na task FC2-EX-38 e em `docs/domain/flex.md`; a conta é a função pura `computeLimits` (`src/server/modules/budget/domain/limits.ts`).

## Alternativas consideradas
### Alternativa A — Envelopes com rolagem e atribuição de cada real
Controle fino, mas exige manutenção a cada ciclo. Os motivos do ADR-022 para recusá-la continuam valendo.

### Alternativa B — Descontar a subcategoria do limite da mãe
Os limites ficariam disjuntos, ao custo dos efeitos descritos no item 3.

### Alternativa C — Gravar "Lazer e outros" como linha
Exigiria migration e manutenção, e a linha poderia divergir do Flex.

## Consequências
### Positivas
- Um gasto muda só o limite da própria categoria (e os sublimites dela) ou "Lazer e outros".
- Sem migration e sem carga retroativa: as linhas existentes já são limites.

### Negativas
- Um gasto pode aparecer em dois limites (sublimite e mãe); só os principais se somam.
- Os restantes podem somar mais que o livre do ciclo (limite estourado ou caixa menor que o Flex). Isso é mostrado (`uncoveredCents`), não corrigido.

### Riscos
- Linhas que somam mais que o Flex deixam "Lazer e outros" com limite zero. O sistema avisa (`overAllocatedCents`) e não bloqueia nem ajusta.

## Plano de adoção
1. FC2-EX-38: domínio e leitura, tools e telas.

## Validação
- Sem `overAllocatedCents`, a soma dos restantes dos limites principais e de "Lazer e outros" é igual, ao centavo, ao restante do Flex (testado em `limits.test.ts`).

## Revisão
Após 3 ciclos de uso, ou se o dono pedir rolagem de sobra entre ciclos.
