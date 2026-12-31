---
estado: real
fonte: src/app/(app)/planejar/, src/components/planejar/, src/components/limits/, src/server/modules/budget/application/get-plan.ts; tasks FC2-F3-05, FC2-F3-09 e FC2-EX-38
ultima-revisao: 2026-12-31
---

# Tela Planejar

Responde "para onde vai a renda deste ciclo". `page.tsx` é um Server Component fino: valida a sessão, chama `getPlan` e, para editar, `listSeries` (inclui desativadas) e `getBudgetCycle` (linhas e renda esperada), e entrega tudo a `PlanningView`. A tela só formata; os números vêm das engines. Exemplos aqui são fictícios.

## Seções (ordem no celular; duas colunas a partir de 1024 px)

| Seção | Conteúdo | Ações |
| --- | --- | --- |
| Orçamento do ciclo | restante, barra geral com marcador do dia, categorias, limites, sugestão, colchão | Editar flex, colchão e renda esperada; "usar" a sugestão (`PUT /api/budget`) |
| Linhas do orçamento | linhas Fixa, Não mensal (valor anual e parte do ciclo) e Vigiada (watchlist) | criar (`POST /api/budget/lines`), editar (`PATCH`), remover com confirmação (`DELETE`) |
| Renda e alocação | renda prevista (base, dias presenciais × adicional, data), DAS, teto do MEI, barra de alocação | link para `/mais` |
| Contas fixas previstas | atrasados, séries ativas | Nova recorrência (`POST /api/recurring`), tocar na linha edita (`PATCH`), desativar com confirmação (`DELETE`), reativar |
| Metas | progresso, restante, valor por mês, previsão | Nova meta (`POST /api/goals`), aportar (`POST .../contributions`), editar (`PATCH`), arquivar com confirmação (`DELETE`), reordenar prioridades (`POST /api/goals/reorder`), comprar desejo (`POST .../purchase`) |
| Dívidas | taxa decrescente (desempate por saldo), juros do mês, parcela do ciclo, quitação prevista | |
| Quanto custa a sua vida | custo por mês, por dia e meses cobertos pela reserva | |

Toda mutação mostra toast e recarrega com `router.refresh()`. Há Desfazer em todas, menos arquivar meta e comprar desejo: não existe rota que as reverta. O botão de envio fica bloqueado durante a chamada (o backend não é idempotente em aportes) e o erro aparece dentro da sheet.

## Limites (FC2-EX-38)

- O cartão "Limites" (antes "Vigiadas") usa a mesma linha da Hoje, com restante, situação em texto e sublimites (ver [`padroes-de-tela.md`](padroes-de-tela.md)). Aparece com pelo menos uma linha que seja limite, mesmo sem Flex (aí não há "Lazer e outros").
- Em "Lazer e outros", "O que entra aqui" abre as categorias que formam o gasto e explica: "É o Flex menos os outros limites. Para mudar, edite o Flex."
- Em "Gasto flex por categoria", a barra com limite próprio que soma subcategorias também listadas diz "com as subcategorias".
- Ajuda da linha Vigiada: "Separa um limite para a categoria. Aumentar este limite diminui o de Lazer e outros." Com a categoria dentro de outra com limite: "Fica dentro do limite de {nome} e não muda Lazer e outros."
- O parentesco das categorias desses dois textos vem de `listCategoryTree`, lido em `page.tsx` (o `PlanView` não o traz). Se a leitura falhar, os textos de subcategoria não aparecem.

## Edição

- **Parcela de empréstimo e DAS**: crie uma linha Fixa com a categoria do pagamento para ele sair do gasto flex. A linha não entra na alocação (ver Composição).
- **Série**: só os campos alterados são enviados, porque mudar valor, conta, categoria, data ou regra refaz os previstos futuros. O tipo não muda. Regra que o formulário não representa (ex.: a cada 2 semanas) aparece como "Regra atual" e é preservada.
- **Linha herdada** do ciclo anterior: editar ou remover grava o ciclo atual e não altera o histórico. Cada categoria entra em uma linha só.
- **Meta**: o tipo não muda; o alvo da quitação vem da dívida.

## Composição (`getPlan`)

- **Renda**: eventos das regras ativas cujo dia nominal de pagamento cai no ciclo; recebido (`CLEARED`/`RECONCILED`) mostra o valor real.
- **Fixas**: ocorrências no ciclo das séries ativas `BILL` e `SUBSCRIPTION` sem vínculo com empréstimo. Linhas `FIXED` do orçamento não são somadas (repetiriam séries, parcelas e DAS). A despesa que é ocorrência de série não entra no gasto flex (`docs/domain/flex.md`).
- **Parcelas**: só de empréstimos (módulo `debts`), com vencimento no ciclo, pagas ou não, mais as atrasadas de ciclos anteriores. Parcelas de compra no cartão já consomem o flex pela data e ficam de fora.
- **Alocação**: `computeAllocation`; percentuais com 1 casa somam 100,0. Com excesso, o trecho além da renda fica em `--fc-out` com "falta R$ X para sair do vermelho". Sem renda prevista, não há barra.
- **Sugestão do flex**: `explainFlexSuggestion` com fixas, parcelas de empréstimo, DAS, provisão de não mensais e colchão; histórico = gasto flex dos ciclos fechados com movimento entre os 3 anteriores.
- **Custo de vida**: `computeLivingCost`, sem as parcelas atrasadas de ciclos anteriores. Com 3 ciclos de histórico usa a média; com menos, projeta o ciclo atual (sem gasto no ciclo, usa a média do que houver).
- **Falhas**: cada fonte que lança erro vira estado vazio e entra em `unavailable`; a tela avisa e não mostra o vazio "positivo". O log leva só o nome do erro.

## Estados

Sem renda: convite com link para Mais. Flex zero: convite para definir, sem marcador. Ciclo ainda não gravado: flex, colchão e linhas herdados do anterior, com aviso. Sem dívidas: estado vazio positivo. Carregando: `loading.tsx` com `Skeleton`.

## Fora desta entrega

Desarquivar meta, retirada e aporte com transferência, conta, categoria e observações da meta, tolerâncias de valor e de dia e data final da série, detalhe da dívida, controle segmentado de 4 seções, busca em séries e modo privacidade.
