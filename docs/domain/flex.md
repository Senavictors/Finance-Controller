---
estado: real
fonte: src/server/modules/budget/ (domain, application, infra, http); tasks FC2-F3-03 e FC2-EX-10; ADR-021; ADR-022; ADR-035; task FC2-EX-38
ultima-revisao: 2026-12-31
---

# Orçamento Flex: 3 baldes, ciclo e watchlists

O dono não mantém envelope por categoria. Cada ciclo tem um único número flex para os gastos variáveis do dia a dia; contas previsíveis e gastos anuais ficam fora dele. Exemplos nesta página são fictícios. Centavos inteiros; datas `YYYY-MM-DD` no domínio e meio-dia UTC no banco; `today` sempre é parâmetro.

## Baldes

| Balde | O que é | `plannedCents` da linha | Peso no ciclo |
| --- | --- | --- | --- |
| `FIXED` | contas, assinaturas, parcelas de empréstimo, DAS | valor do ciclo | o próprio valor |
| `NON_MONTHLY` | IPVA, seguro anual, presentes, manutenção | valor **anual** | provisão `ceil(anual / 12)` |
| `FLEX` | variáveis do dia a dia | planejado da categoria (opcional) | não soma ao flex |

Convenções das linhas (`BudgetLine`):

- Uma categoria tem no máximo uma linha por ciclo (`BUDGET_DUPLICATE_LINE`).
- A categoria segue o balde da própria linha ou o do **ancestral mais próximo** com linha; sem linha, é FLEX. Uma linha `FIXED` em "Moradia" tira "Energia" do flex; uma linha `FLEX` em uma filha a traz de volta.
- Linha `FIXED` ou `NON_MONTHLY` sem categoria é só um compromisso nomeado: não muda o balde de ninguém.
- Linha `FLEX` com categoria e `plannedCents > 0` é o planejado da categoria **e** a watchlist: limite próprio, que soma as subcategorias, com aviso em 80% e estouro em 100%. Com `0`, só marca a categoria como FLEX.

## Ciclo

`resolveCycle(today, { mode, payDay })` devolve `{ start, end, dayIndex, daysInCycle, daysRemaining }`.

- `CALENDAR_MONTH`: do dia 1 ao último dia do mês.
- `INCOME_CYCLE`: do pagamento mais recente `<= today` até a véspera do próximo. `payDay` 29, 30 ou 31 em mês curto cai no último dia.
- `daysRemaining` conta de hoje até `end`, inclusive, mínimo 1.
- O modo vem de `UserSettings.cycleMode` (padrão `INCOME_CYCLE`). O `payDay` vem da `IncomeRule` ativa e vigente de maior base (regra com início futuro só vale se nenhuma outra já começou). Sem regra, o ciclo cai para o mês calendário e o resultado traz a premissa `NO_INCOME_RULE_CALENDAR_FALLBACK`.
- **Não há ajuste de dia útil**: o ciclo começa no dia nominal do pagamento, mesmo que a renda prevista (módulo `income`, `paymentAdjust`) caia em outro dia.

Exemplo com `payDay = 5`: em 05/10/2026 o ciclo é 05/10 a 04/11 (`dayIndex = 1`); em 04/10/2026 é 05/09 a 04/10 (`daysRemaining = 1`).

## Herança entre ciclos (FC2-F3-05)

Enquanto o ciclo corrente não é gravado, `getBudgetCycle` e `getFlex` devolvem `isVirtual: true` com flex, colchão e linhas do ciclo anterior mais recente do usuário, `inheritedFrom` (início dele) e a premissa `CYCLE_INHERITED`. Sem ciclo anterior: flex 0, colchão das configurações, sem linhas e `CYCLE_NOT_CONFIGURED`.

- A primeira escrita do ciclo (`upsertBudgetCycle` ou `upsertBudgetLine`) cria o ciclo copiando flex, colchão e linhas, de forma atômica; o valor informado prevalece. `expectedIncomeCents` não é copiado.
- Linhas herdadas aparecem com id `inherited:<id>`. Editar ou remover uma delas grava o ciclo corrente e altera só a cópia; o ciclo anterior não muda.
- A engine Disponível usa o flex herdado; só zera flex e gasto quando não há nada a herdar.

## Gasto flex

Entra: lançamento `EXPENSE` não `PLANNED`, com `excludeFromBudget = false`, data dentro do ciclo, em categoria FLEX ou sem categoria (categoria apagada também conta como "Sem categoria").

Reduz: estorno, gravado no ledger como `INCOME` com `refundOfId` apontando para uma despesa. Conta na data do estorno (mesmo que a compra seja de um ciclo anterior) e é ignorado se a despesa original está excluída do orçamento. O desconto de antecipação de parcelas usa o mesmo vínculo.

Reduz também o estorno importado (extrato, fatura ou captura), gravado como `ADJUSTMENT` com a tag `estorno` e sem `refundOfId` (FC2-EX-10). Conta na data e na categoria do próprio estorno e respeita o `excludeFromBudget` dele. Crédito no cartão que a descrição identifica como pagamento de fatura não abate (`isCardPaymentCredit`, o mesmo critério dos relatórios). Como não há vínculo com a compra, o app não sabe se o original era ocorrência de série ou estava fora do orçamento: nesses casos o dono marca o estorno com `excludeFromBudget`.

Não entra: `TRANSFER`, `CARD_PAYMENT`, `FEE`, `INTEREST`, `ADJUSTMENT` sem a tag `estorno` (ajuste de conferência de saldo), entradas, `PLANNED` e categorias `FIXED`/`NON_MONTHLY`.

Também não entra a despesa que é ocorrência de série recorrente (`seriesId` preenchido), nem o estorno dela, mesmo sem linha `FIXED` na categoria (FC2-F3-05): a conta já é compromisso fixo na alocação, na sugestão e no custo de vida. Pagamento de parcela de empréstimo e de DAS não tem `seriesId` e segue a regra da categoria.

O ledger guarda valor assinado (saída negativa); `toFlexTx` converte para o contrato da engine (positivo = gasto). O orçamento só **lê** lançamentos.

### O que "data da compra" significa no cartão

- Compra à vista: a data da compra, mesmo que a fatura vença no ciclo seguinte.
- Compra parcelada: o módulo `cards` cria um lançamento por parcela, datado em **compra + (n-1) meses**. O flex recebe cada parcela no ciclo da sua data, não o total no mês da compra.
- Parcela futura nasce `PLANNED` e só entra depois que o sync de status do cartão a promove.
- Parcela antecipada: o lançamento passa a ter a data da antecipação e entra no ciclo dela.

## Fórmulas

```text
spent      = Σ gasto flex
remaining  = flex − spent                          (pode ser negativo)
ideal hoje = floor(flex × dayIndex / daysInCycle)
pace       = spent / (flex × dayIndex / daysInCycle)   (null se flex = 0; > 1 = adiantado)
pctOfFlex  = spent_categoria / flex × 100
```

Status por categoria:

- Com watchlist: gasto contra o limite próprio; `WARN` a partir de 80%, `OVER` a partir de 100%. `pace` também é contra o limite.
- Sem watchlist: `WARN` acima de 40% do flex, `OVER` acima de 60% (parametrizável em `computeFlex(input, { warnAbovePct, overAbovePct })`); `pace` contra o flex inteiro.

## Limites separados (FC2-EX-38, ADR-035)

Cada linha `FLEX` com categoria e valor é um limite que responde por si; o que sobra do Flex é mais um limite, calculado. `computeLimits` (`budget/domain/limits.ts`, puro) recebe as linhas, as categorias e o resultado de `computeFlex`, e não muda nenhum número do Flex.

| Regra | O que vale |
| --- | --- |
| RN-01 principal | linha limite sem nenhum ancestral com limite |
| RN-02 sublimite | o pai é o ancestral mais próximo com limite (mesma linhagem das watchlists) |
| RN-03 gasto | o de `computeFlex().watch`; `remainingCents = limitCents − spentCents`, pode ser negativo |
| RN-04 `rest` | `limite = max(0, Flex − Σ principais)`; `gasto = gasto do Flex − Σ gasto dos principais` (inclui sem categoria; pode ser negativo por devolução); não existe com Flex zero |
| RN-05 nome | "Lazer e outros"; "Outros gastos" se houver limite na categoria de chave `lazer` |
| RN-06 excesso | `overAllocatedCents = max(0, Σ principais − Flex)`, só com Flex maior que zero; nada é bloqueado |
| RN-07 o que cabe | `availableCents = min(restante, availableCents do pai)`; no principal e em `rest`, o próprio restante |
| RN-08 ritmo | situação por `limitStatus` (80% e 100%); `pace = gasto × dias / (limite × dia)`, `null` com limite zero; `idealSpentTodayCents = floor(limite × dia / dias)` |
| RN-09 independência | um gasto muda o limite da categoria dele (e os sublimites) ou `rest`; o que passa do livre aparece em `uncoveredCents` (ver `disponivel.md`) |
| RN-10 fechamento | sem excesso, Σ restantes dos principais e de `rest` = restante do Flex, ao centavo |
| RN-11 fora | linha `FLEX` sem categoria ou com valor zero continua dentro de `rest`; `FIXED` e `NON_MONTHLY` ficam de fora |
| RN-12 | centavos inteiros; `today` é parâmetro; nenhuma soma na tela nem na tool |

Campos: `limits.items` (principais na ordem das linhas, cada um seguido dos sublimites, `rest` por último), `allocatedCents` (só os principais), `overAllocatedCents` e `restCategories` (categorias que formaram o gasto de `rest`, do maior para o menor). Cada item tem `key` (`line:<id>` ou `rest`), `kind`, `lineId`, `categoryId`, `label`, `parentKey`, `limitCents`, `spentCents`, `remainingCents`, `availableCents`, `pct`, `pace`, `idealSpentTodayCents` e `status`. Ciclo herdado usa os limites herdados (`lineId` com `inherited:`). Em `getPlan`, `flex.limits` traz também `categoryName` por item e `name` em `restCategories`.

Exemplo fictício (Flex 3.000,00, ciclo 05/10 a 04/11, hoje 20/10):

| Limite | Valor | Gasto | Restante | Situação |
| --- | --- | --- | --- | --- |
| Transporte | 600,00 | 355,00 | 245,00 | `OK` |
| Comida fora | 900,00 | 700,00 | 200,00 | `OK` |
| Restaurantes, dentro de Comida fora | 400,00 | 380,00 | 20,00 | `WARN` |
| Lazer e outros | 1.500,00 | 700,00 | 800,00 | `OK` |

Gasto do Flex 1.755,00; restante 1.245,00 = 245,00 + 200,00 + 800,00. Reservado nas linhas: 1.500,00, e não 1.900,00. Um churrasco de 120,00 em lazer muda só "Lazer e outros" (gasto 820,00, restante 680,00).

## Sugestão do flex

`capacidade = max(0, renda − fixas − parcelas − DAS − provisão − colchão − reserva)`.

Sem desconto em dobro: `parcelas` são só as de **empréstimo**. Parcela de compra no cartão já consome o flex pela data de cada parcela e não é subtraída. `fixas` são as séries `BILL`/`SUBSCRIPTION` do ciclo (ver `docs/ui/planejar.md`).

`suggestFlex` sem `recentFlexSpentCents` devolve a capacidade. Com o histórico dos ciclos fechados (ADR-022): `min(média dos 3 últimos, capacidade)`; histórico vazio: `min(30% da renda, capacidade)`. `explainFlexSuggestion` devolve também `basis`, `capacityCents`, `obligationsCents`, `shortfallCents` e `cyclesUsed`.

Exemplo: renda 6.000,00, fixas 2.500,00, parcelas 800,00, DAS 80,00, provisão 150,00, colchão 200,00 e reserva 300,00 dão flex 1.970,00.

## Como chamar

Na borda (rota, job, bot): `const deps = getBudgetDeps()` de `@/server/modules/budget/infra/default-deps`. Os tipos e funções saem de `@/server/modules/budget`. Em testes, `createInMemoryBudgetRepository()`. `today` é o dia de São Paulo: `calendarDayInZone(new Date())`.

| Chamada | Resultado |
| --- | --- |
| `resolveCycle(today, { mode, payDay })` | janela e posição no ciclo (puro) |
| `computeFlex(input)` | `FlexResult` (puro) |
| `computeLimits(input)` | `LimitsResult` (puro) |
| `getFlex(userId, { today }, deps)` | `FlexResult` + `cycle`, `mode`, `isVirtual`, `cushionCents`, `fixedPlannedCents`, `nonMonthlyProvisionCents`, `categories` (nome e balde), `assumptions`, `limits` |
| `getBudgetCycle(userId, { today }, deps)` | ciclo (virtual se não gravado: herda o anterior ou flex 0 e colchão das settings), linhas com `cyclePlannedCents`, totais, premissas |
| `upsertBudgetCycle(userId, { today, flexCents?, cushionCents?, expectedIncomeCents? }, deps)` | cria/atualiza o ciclo que contém `today`; campo omitido não muda |
| `upsertBudgetLine(userId, { today, id?, bucket?, categoryId?, label?, plannedCents? }, deps)` | sem `id` cria no ciclo corrente (criando o ciclo); com `id` edita |
| `removeBudgetLine(userId, lineId, deps, today?)` | remove (`today` é exigido para linha herdada); linha de outro usuário = não encontrada |
| `getPlan(userId, { today }, deps)` | `PlanView` da tela Planejar (deps: `getPlanDeps()`) |

## HTTP

| Rota | Corpo | Resposta |
| --- | --- | --- |
| `GET /api/budget` | | `BudgetCycleView` |
| `PUT /api/budget` | `{ flexCents?, cushionCents?, expectedIncomeCents? }` | `BudgetCycleView` |
| `POST /api/budget/lines` | `{ bucket, categoryId?, label, plannedCents }` | 201 `{ line }` |
| `PATCH /api/budget/lines/[id]` | parcial | `{ line }` |
| `DELETE /api/budget/lines/[id]` | | `{ deleted: true }` |
| `GET /api/budget/flex` | | `FlexView` (superconjunto de `FlexResult`) |

Todas exigem sessão. Erros: `BUDGET_INVALID_INPUT` 400, `BUDGET_LINE_NOT_FOUND` e `BUDGET_CATEGORY_NOT_FOUND` 404, `BUDGET_DUPLICATE_LINE` 409, validação Zod 400.

## Diferenças entre o texto da task e o schema

- `BudgetCycle` tem `startDate`, `endDate`, `flexAmount`, `cushion`, `expectedIncome`; não tem `mode` (vem das settings).
- `BudgetLine` não tem `userId` (escopo pelo ciclo), `seriesId`, `annualCents`, `watch` nem `watchLimitCents`; as convenções acima substituem esses campos.

## Limites conhecidos

- Não há teto de 5 watchlists: toda linha FLEX com categoria e valor é um limite (ADR-035, que substitui esse ponto do ADR-022).
- O abatimento da reserva acumulada de `NON_MONTHLY` pelo gasto real não é calculado.
