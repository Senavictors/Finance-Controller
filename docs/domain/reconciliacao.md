---
estado: real
fonte: src/server/modules/ledger/ (reconcile-account, get-balance-as-of, list-reconciliations, domain/reconciliation) e src/app/(app)/mais/contas/reconcile-sheet.tsx (task FC2-F1-04); ADR-019, ADR-025
ultima-revisao: 2026-12-23
---

# Conferência de saldo

O usuário informa o saldo real de uma conta numa data; o sistema compara com o ledger e, se pedido, cria pelo próprio ledger o ajuste da diferença. O saldo nunca é editado direto (ADR-019).

## Saldo numa data

`getBalanceAsOf(accountId, asOfDate)`: saldo comparável com o informado, sobre os lançamentos da conta com `date <= asOfDate`. A regra é a função pura `comparableBalance` (`ledger/domain/reconciliation.ts`) e vale igual para `before`, `current`, o desconto do ajuste existente e `pendingUntilDate`.

| tipo de conta | entra na comparação                           | `pendingUntilDate`               |
| ------------- | --------------------------------------------- | -------------------------------- |
| `CREDIT_CARD` | `CLEARED`, `RECONCILED`, `PENDING`, `PLANNED` | sempre 0                         |
| demais        | `CLEARED`, `RECONCILED`                       | `PENDING` + `PLANNED` até a data |

No cartão, a compra em fatura aberta nasce `PENDING` e o "Valor devido" a inclui; comparar só o compensado faria o ajuste contá-la de novo. Como a data nunca é futura, um `PLANNED` até a data é compra ainda não promovida. Parcelas futuras têm data posterior e ficam fora.

## Regras

| regra           | detalhe                                                                                             |
| --------------- | --------------------------------------------------------------------------------------------------- |
| conta           | do usuário (senão `LEDGER_ACCOUNT_NOT_FOUND`, 404) e não arquivada (`LEDGER_ACCOUNT_ARCHIVED`, 409) |
| data            | hoje (São Paulo) ou passada; futura é `RECON_DATE_IN_FUTURE` (400)                                  |
| ordem           | anterior à última conferência ativa da conta é `RECON_DATE_BEFORE_LAST` (409); igual é permitida     |
| saldo informado | centavos inteiros assinados; cartão com dívida é negativo (a tela pede "Valor devido" e inverte)    |
| ajuste movido   | ajuste da data movido para outra conta ou data: `RECON_ADJUSTMENT_MOVED` (409), sem gravar nada     |

## `reconcileAccount`

`before` é o saldo na data **sem** o ajuste de conciliação já existente daquela conta e data; `difference = bankBalance - before`.

- Sem `createAdjustment`: prévia, nada é gravado. Devolve `status` (`MATCHED`/`MISMATCH`), `before`, `current` (saldo como está hoje, com o ajuste), `bankBalance`, `difference`, `existingAdjustment` e `pendingUntilDate`.
- Com `createAdjustment: true`, numa única transação:
  - `difference != 0`: um lançamento `ADJUSTMENT` com `amount = difference`, `date = asOfDate`, `CLEARED`, `MANUAL`, `NEEDS_REVIEW`, "Ajuste de conciliação", `note` em `notes`, fora do orçamento, `occurrenceKey = reconciliation:<accountId>:<AAAA-MM-DD>`; linha `Reconciliation` `ADJUSTED`.
  - `difference == 0`: linha `MATCHED`, sem lançamento.

Resultado: `{ status, before, after, bankBalance, difference, adjustmentTransactionId, reconciliationId, unchanged }`, com `after === bankBalance`.

## Idempotência por conta e data

- Mesmo valor de novo: nada é gravado, mesmo resultado com `unchanged: true`.
- Outro valor (ou lançamentos novos até a data): o **mesmo** ajuste é atualizado e a **mesma** linha de `Reconciliation`.
- Diferença que volta a zero: o ajuste é apagado e a linha vira `MATCHED`.
- Ajuste apagado à mão: é recriado na próxima conferência da data. Ajuste editado (valor, status): volta a valer o da conferência.
- Ajuste movido (outra conta ou data): prévia e gravação são recusadas com "O ajuste desta conferência foi movido. Devolva-o para a conta e a data originais ou apague-o antes de conferir de novo."

Não há índice único em `reconciliations`; a unicidade por conta e data é garantida por procura e atualização sob lock.

## Concorrência

Ordem de locks (compatível com a global de [`ledger.md`](ledger.md)): advisory lock da `occurrenceKey`, linha do ajuste existente, linha de `account_balances` da conta. Em deadlock o repositório refaz a transação uma vez.

Limite conhecido: uma edição que mude **só a data** de um lançamento não altera saldo e por isso não espera o lock da conta. Se cair no meio de uma conferência, a próxima conferência da data corrige o ajuste.

## Persistência e código

Porta `ReconciliationRepository` no módulo `ledger` (Prisma em `infra/`, escrevendo pelo handle da mesma transação; versão em memória para testes). Fachada: `getReconciliationService()` em `@/server/modules/ledger/service`. Rotas em [`../api/accounts.md`](../api/accounts.md). Não há tool MCP para conciliar (ADR-025: escrita destrutiva exige a UI).

## O que não é feito

Os lançamentos **não** são marcados como `RECONCILED` (sem travamento), não há desfazer nem lista de suspeitos: o histórico ainda está incompleto e travar lançamentos atrapalharia a correção. Para desfazer um ajuste, apague o lançamento "Ajuste de conciliação"; a linha do histórico permanece, sem vínculo com o lançamento e continua bloqueando datas anteriores.

O ajuste de cartão não entra em nenhuma fatura (`statementId` nulo): a soma das faturas pode divergir da dívida da conta.
