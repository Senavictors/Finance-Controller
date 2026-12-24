---
estado: real
fonte: src/app/(app)/planejar/, src/components/planejar/, src/server/modules/budget/application/get-plan.ts; task FC2-F3-05
ultima-revisao: 2026-12-24
---

# Tela Planejar

Responde "para onde vai a renda deste ciclo". `page.tsx` é um Server Component fino: valida a sessão, chama `getPlan(userId, { today }, getPlanDeps())` e entrega o `PlanView` a `PlanningView`. A tela só formata; os números vêm das engines. Exemplos aqui são fictícios.

## Seções (ordem no celular; duas colunas a partir de 1024 px)

| Seção | Conteúdo | Ações |
| --- | --- | --- |
| Orçamento do ciclo | restante, barra geral com marcador do dia, categorias, vigiadas (OK, Atenção, Estourado), sugestão, colchão | Editar flex, "usar" a sugestão (`PUT /api/budget`) |
| Renda e alocação | renda prevista (base, dias presenciais × adicional, data), DAS, teto do MEI, barra de alocação | link para `/mais` |
| Contas fixas previstas | atrasados, séries ativas | Nova recorrência (`POST /api/recurring`), desativar (`DELETE`) |
| Metas | progresso, restante, valor por mês, previsão | Nova meta (`POST /api/goals`), aportar (`POST .../contributions`) |
| Dívidas | taxa decrescente (desempate por saldo), juros do mês, parcela do ciclo, quitação prevista | |
| Quanto custa a sua vida | custo por mês, por dia e meses cobertos pela reserva | |

Toda mutação mostra toast com Desfazer e recarrega com `router.refresh()`. O botão de aportar fica desabilitado durante o envio porque o backend não é idempotente em aportes.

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

Editar ou arquivar meta, reordenar prioridades, converter desejo em compra, retirada e aporte com transferência, editar linhas por categoria e watchlists, editar série e faixa de valor, detalhe da dívida, controle segmentado de 4 seções, busca em séries e modo privacidade.
