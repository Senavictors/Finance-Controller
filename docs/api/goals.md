---
estado: real
fonte: src/app/api/goals/** e src/server/modules/goals/http/ (task FC2-F3-07)
ultima-revisao: 2026-12-23
---

# API de metas

Todas exigem sessão (401) e filtram por `userId`. Valores em centavos, datas `YYYY-MM-DD`. Regras em [`../domain/goals.md`](../domain/goals.md).

| rota                                | corpo / query                                                                              | resposta                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------- |
| `GET /api/goals`                    | `kind?`, `includeArchived?`                                                                | 200 `{ goals }`                         |
| `POST /api/goals`                   | `kind, name, targetCents?, targetDate?, accountId?, loanId?, categoryId?, notes?`          | 201 `{ goal }`                          |
| `PATCH /api/goals/[id]`             | campos acima exceto `kind`; `null` limpa                                                   | 200 `{ goal }`                          |
| `DELETE /api/goals/[id]`            | arquiva                                                                                    | 200 `{ goal }`                          |
| `POST /api/goals/[id]/contributions` | `amountCents` (negativo retira), `date?`, `linkTransfer?`, `fromAccountId?`               | 201 `{ goal, transfer, warnings }`      |
| `POST /api/goals/[id]/purchase`     | `accountId, amountCents?, date?, installmentCount?, categoryId?, clientRequestId?`         | 201 (200 na repetição) `{ goal, alreadyPurchased, transactionIds }` |
| `POST /api/goals/reorder`           | `orderedIds` (todas as `PRIORITY` ativas)                                                  | 200 `{ goals }`                         |

`clientRequestId` é aceito e ignorado: a conversão é idempotente pelo estado da meta. Aportes não são idempotentes (não há onde registrar a chave).

## Erros

`{ error, code, details? }`.

| código                                                                                         | HTTP |
| ---------------------------------------------------------------------------------------------- | ---- |
| `GOAL_INVALID_INPUT`, `GOAL_INVALID_ORDER`, `VALIDATION_FAILED`                                | 400  |
| `GOAL_NOT_FOUND`, `GOAL_ACCOUNT_NOT_FOUND`, `GOAL_LOAN_NOT_FOUND`, `GOAL_CATEGORY_NOT_FOUND`   | 404  |
| `INSUFFICIENT_SAVED`, `GOAL_NOT_ACTIVE`, `GOAL_DERIVED_VALUE`, `GOAL_NOT_WISH`                 | 409  |

Erros `LEDGER_*` e de cartões (ex.: `CARD_NOT_CONFIGURED`) passam com o status de origem.
