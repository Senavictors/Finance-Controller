---
estado: real
fonte: src/app/api/capture/, src/server/modules/capture/ (task FC2-F2-03)
ultima-revisao: FC2-F2-03 2026-12-24
---

# Captura

Quatro rotas finas sobre os mesmos use-cases que o bot e o MCP devem usar (`getCaptureService()`, ADR-025). Todas exigem sessão (cookie HttpOnly) e filtram por `userId`. Valores em centavos inteiros; datas `AAAA-MM-DD`. As regras por tipo estão em [`docs/domain/captura.md`](../domain/captura.md).

## POST /api/capture

Grava um rascunho. `201` na criação; `200` quando o `clientRequestId` já existia (`duplicate: true`, nada é escrito).

| Campo | Tipo | Observação |
|---|---|---|
| `clientRequestId` | UUID | obrigatório; chave de idempotência e token de desfazer |
| `kind` | `EXPENSE`, `INCOME`, `TRANSFER` | |
| `isRefund` | boolean | padrão `false`; só com `INCOME` |
| `amountCents` | inteiro > 0 | total da compra |
| `installments` | `{ count: 2..24 }` ou `null` | só despesa em cartão |
| `description` | 1 a 120 caracteres | |
| `accountId` | id | origem, na transferência |
| `toAccountId` | id ou `null` | obrigatório em `TRANSFER`, diferente da origem |
| `categoryId` | id ou `null` | ignorada em `TRANSFER` |
| `date` | `AAAA-MM-DD` | |
| `tags` | até 10 de 32 caracteres | gravadas em minúsculas |
| `source` | `QUICKADD`, `BOT`, `MANUAL` | padrão `QUICKADD` |
| `rawText` | até 500 caracteres | vai para `rawDescription` só em despesa, entrada e estorno em conta de caixa (transferência e cartão descartam) |
| `userLockedFields` | `categoryId`, `accountId`, `amount`, `date` | só `categoryId` tem efeito (`categorySource: USER`) |

Resposta:

```json
{
  "transactionIds": ["..."],
  "purchaseId": null,
  "statement": { "key": "AAAA-MM", "dueDate": "AAAA-MM-DD", "closingDate": "AAAA-MM-DD", "isCurrent": true },
  "impactsCycleCash": true,
  "status": "CLEARED",
  "undoToken": "<clientRequestId>",
  "duplicate": false
}
```

`statement` e `purchaseId` são `null` fora do cartão. `status` é `PLANNED` só para data futura (no cartão, o lançamento pode estar `PENDING` no ledger).

## POST /api/capture/preview

Mesmo corpo (`clientRequestId` e `description` opcionais). Não escreve.

```json
{
  "status": "CLEARED",
  "statement": { "key": "AAAA-MM", "closingDate": "...", "dueDate": "...", "isCurrent": true, "daysUntilDue": 12 },
  "schedule": [{ "n": 1, "amountCents": 1000, "date": "...", "statementKey": "AAAA-MM", "dueDate": "..." }],
  "impactsCycleCash": true,
  "cardNotConfigured": false
}
```

`schedule` é vazio fora do cartão. Cartão sem limite, fechamento ou vencimento devolve `cardNotConfigured: true` (na gravação vira erro).

## POST /api/capture/undo

Corpo `{ "undoToken": "<UUID>" }`. Resposta `{ "transactionIds": [...] }` com os lançamentos apagados. Segundo desfazer do mesmo token: `404`.

## GET /api/capture/context

```json
{
  "today": "AAAA-MM-DD",
  "maxInstallments": 24,
  "accounts": [{ "id": "", "name": "", "type": "", "issuerKey": null, "cardConfigured": false }],
  "categories": [{ "id": "", "name": "", "type": "EXPENSE", "icon": null, "colorKey": null, "parentId": null }],
  "defaultAccountId": null
}
```

Contas e categorias não arquivadas, na ordem do usuário. `defaultAccountId` é a conta da despesa ou entrada manual/quick-add criada por último.

## Erros

Corpo `{ "error", "code" }`.

| Código | Status |
|---|---|
| `CAPTURE_INVALID_INPUT` | 400 |
| `CAPTURE_INSTALLMENTS_REQUIRE_CARD` | 400 |
| `CAPTURE_INSTALLMENT_TOO_SMALL` | 400 |
| `CAPTURE_CATEGORY_TYPE_MISMATCH` | 400 |
| `CAPTURE_TRANSFER_TO_CARD_USE_PAYMENT` | 400 |
| `CAPTURE_CARD_REFUND_UNSUPPORTED` | 400 |
| `CAPTURE_CARD_INCOME_UNSUPPORTED` | 400 |
| `CAPTURE_CARD_NOT_CONFIGURED` | 400 |
| `CAPTURE_ACCOUNT_NOT_FOUND`, `CAPTURE_CATEGORY_NOT_FOUND`, `CAPTURE_NOT_FOUND` | 404 |
| `CAPTURE_ACCOUNT_ARCHIVED`, `CAPTURE_UNDO_EXPIRED`, `CAPTURE_UNDO_NOT_ALLOWED` | 409 |
| `VALIDATION_FAILED`, `INVALID_JSON` | 400 |
| `UNAUTHORIZED` | 401 |

Os módulos de ledger e cartões repassam os próprios códigos, por exemplo `LEDGER_CARD_TRANSFER_SOURCE` (400) e `PURCHASE_HAS_PAID_INSTALLMENTS` ou `PURCHASE_HAS_REFUNDS` (409, ao desfazer).
