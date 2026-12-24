---
estado: real
fonte: src/server/modules/goals/ (task FC2-F3-07); ADR-002, ADR-025, ADR-028
ultima-revisao: 2026-12-23
---

# Metas

Módulo `src/server/modules/goals/{domain,application,infra,http}`. Rotas em `src/app/api/goals/**` ([contrato](../api/goals.md)). Alimenta a tela Planejar (F3-05). Substitui o `Goal` e a wishlist do 1.x.

## Tipos (`Goal.kind`)

| kind          | significado | poupado (`currentCents`)        | quando fica `DONE`                |
| ------------- | ----------- | ------------------------------- | --------------------------------- |
| `RESERVE`     | reserva     | aportes e retiradas             | poupado >= alvo (reabre se cair)  |
| `PRIORITY`    | prioridade  | aportes e retiradas             | poupado >= alvo (reabre se cair)  |
| `WISH`        | desejo      | aportes e retiradas             | só quando convertido em compra    |
| `DEBT_PAYOFF` | quitação    | `principal - saldo devedor`     | dívida quitada (calculado na leitura) |

`ARCHIVED` sai da listagem padrão, não aceita alteração nem aporte e não há operação de desarquivar.

## Progresso (`domain/progress.ts`)

`GoalProgress = { goalId, percent, remainingCents, monthlyNeededCents, etaDate, onTrack }`, função pura com `today` e `monthlyPaceCents` injetados.

- `percent`: 0 a 100, uma casa, truncado (só chega a 100 quando atingida).
- `remainingCents = max(0, alvo - poupado)`.
- `monthlyNeededCents = ceil(restante / meses completos até targetDate)`, mínimo 1 mês; `null` sem data. Data passada: igual ao restante e `onTrack = false`.
- `etaDate`: hoje + `ceil(restante / ritmo)` meses; `onTrack = etaDate <= targetDate`. Ritmo zero: sem previsão e `onTrack = false`.
- Meta atingida: `etaDate = null`, `onTrack = true` se houver data.
- **Não há histórico de aportes**: os use-cases passam ritmo `null`, então `RESERVE`, `PRIORITY` e `WISH` têm `etaDate = null` e `onTrack = null` (exceto data passada ou meta atingida).
- `DEBT_PAYOFF`: alvo = principal, poupado = principal menos saldo devedor (contrato `PAID_OFF` conta como quitado), `etaDate` = `payoffDate` do resumo da dívida (`getDebtDetail`). Cheque especial e rotativo não têm principal e não viram meta. Dívida apagada: `loanMissing = true` e valem os últimos valores gravados.

## Regras

- Centavos inteiros; alvo > 0; datas ao meio-dia UTC; "hoje" é o dia de São Paulo.
- `accountId` é do usuário e não pode ser cartão; `loanId` e `categoryId` são do usuário.
- Aporte positivo soma, negativo retira; nunca fica negativo (`INSUFFICIENT_SAVED`); data futura rejeitada; quitação não aceita aporte (`GOAL_DERIVED_VALUE`).
- Com `linkTransfer`, o aporte cria a transferência `fromAccountId -> goal.accountId` (a retirada faz o caminho inverso), com tag `meta:<goalId>`, na mesma transação da meta. Sem ele, o registro é apenas lógico e pode divergir do saldo real da conta.
- Prioridades: ordem única 1..n entre as metas `PRIORITY`; `reorderPriorities` exige todas as ativas e empurra concluídas e arquivadas para o fim.
- Conversão de desejo: despesa em conta (ledger) ou compra no cartão com parcelas (cards), tag `meta:<goalId>` em todos os lançamentos e `occurrenceKey = goal-purchase:<goalId>` no primeiro. Idempotente pelo estado da meta, lido com a linha travada na mesma transação: repetir devolve `alreadyPurchased: true`. Apagar o lançamento depois não reabre o desejo.

## Como chamar

Importe de `@/server/modules/goals`; na borda, `getGoalsDeps()` de `@/server/modules/goals/infra/default-deps`.

```ts
createGoal(userId, { kind, name, targetCents?, targetDate?, accountId?, loanId?, categoryId?, notes? }, deps): Promise<GoalView>
updateGoal(userId, goalId, patch, deps): Promise<GoalView>
archiveGoal(userId, goalId, deps): Promise<GoalView>
listGoals(userId, { kind?, includeArchived?, now? }, deps): Promise<{ goals: GoalView[] }>
addContribution(userId, goalId, { amountCents, date?, linkTransfer?, fromAccountId? }, deps): Promise<AddContributionResult>
reorderPriorities(userId, orderedIds, deps): Promise<{ goals: GoalView[] }>
convertWishToPurchase(userId, goalId, { accountId, amountCents?, date?, installmentCount?, categoryId? }, deps): Promise<ConvertWishResult>
```

`GoalView`: `id, kind, name, status, targetCents, savedCents, targetDate (YYYY-MM-DD), priority, accountId, loanId, categoryId, notes, reached, purchased, loanMissing, progress`.

## Divergências do texto da task (schema final)

- `type` é `kind`; `savedCents` é `currentCents`; `priorityOrder` é `priority`; `ACHIEVED` e `PURCHASED` são `DONE`.
- Sem `url`/`imageUrl`.
- Sem `GoalContribution`: não há histórico, `removeContribution` (retirada é aporte negativo) nem ritmo médio.
- Sem `clientRequestId` persistido: a conversão é idempotente pelo estado; aportes não são idempotentes.
- Sem `createFromDraft`: a conversão usa as APIs do ledger e dos cartões.
