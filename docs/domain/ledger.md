---
estado: real
fonte: src/server/modules/ledger/ (tasks FC2-F1-01, FC2-F1-09 e FC2-EX-22); decisões em ADR-019, ADR-004, ADR-002, ADR-025
ultima-revisao: 2026-12-27
---

# Ledger, saldos e transferências

O ledger é a fonte de verdade do saldo (ADR-019): toda movimentação é uma `Transaction` com valor **assinado** em centavos, e o saldo de uma conta é a soma dos seus lançamentos por status. `AccountBalance` é só um cache, atualizado na mesma transação que grava o lançamento e sempre reconstruível.

Código: `src/server/modules/ledger/{domain,application,infra,http}`. Rotas: `src/app/api/transactions/**` e `src/app/api/transfers/route.ts`.

## Modelo

- `amount`: inteiro assinado, **nunca zero**; `> 0` entra na conta, `< 0` sai; `|amount| <= 2.000.000.000`.
- `kind` e sinal obrigatório:

| kind                         | sinal                         | observação                                      |
| ---------------------------- | ----------------------------- | ----------------------------------------------- |
| `EXPENSE`, `FEE`, `INTEREST` | `< 0`                         | juros recebidos de investimento usam `INCOME`   |
| `INCOME`                     | `> 0`                         |                                                 |
| `ADJUSTMENT`                 | qualquer, `!= 0`              | saldo inicial (F1-02) e ajuste de conciliação   |
| `TRANSFER`, `CARD_PAYMENT`   | par: `-X` na origem, `+X` no destino | mesmo `transferId`, sempre fora de orçamento |

- **A API recebe o valor em módulo e o use-case aplica o sinal pelo `kind`** (decisão da task). Só `ADJUSTMENT` recebe o valor já assinado. Em transferências o valor também é informado em módulo.
- Lançamento conferido (`RECONCILED`) só aceita rótulos (categoria, notas, tags, estabelecimento, descrição, fora do orçamento). Valor, data, data de compensação (`postedDate`), conta, tipo, situação e exclusão são recusados (`LEDGER_RECONCILED_LOCKED`) até desfazer a conferência. Há também a trava por período (`LEDGER_RECONCILED_PERIOD`, 409): mudar o saldo efetivado até a última conferência da conta exige liberação explícita; ver [`reconciliacao.md`](reconciliacao.md).
- Datas de calendário (`date`, `postedDate`) são sempre meio-dia UTC (ADR-002). A API aceita `YYYY-MM-DD` estrito (`2026-02-30` é rejeitado) e o use-case rejeita `Date` fora do padrão (`LEDGER_INVALID_DATE`).
- Não existe coluna de saldo inicial: ele é um `ADJUSTMENT` "Saldo inicial", `CLEARED`, `excludeFromBudget = true`.

## Status e baldes de saldo

| status       | balde de `AccountBalance` | significado                  |
| ------------ | ------------------------- | ---------------------------- |
| `PLANNED`    | `balancePlanned`          | previsto (futuro)            |
| `PENDING`    | `balancePending`          | lançado, ainda não compensado |
| `CLEARED`    | `balanceCleared`          | compensado                   |
| `RECONCILED` | `balanceCleared`          | conferido com o banco        |

- `current = cleared + pending` (o que existe hoje); `projected = current + planned`.
- Transições: livres entre `PLANNED`/`PENDING`/`CLEARED` (avanço e retrocesso); `RECONCILED` só a partir de `CLEARED`; `RECONCILED -> qualquer` é proibido (`LEDGER_RECONCILED_LOCKED`; desconciliar é o desfazer da conferência).
- Lançamento `RECONCILED` não muda valor, data, conta, tipo nem status e não pode ser apagado; rótulos (categoria, descrição, tags, notas, estabelecimento), data de postagem, `excludeFromBudget` e vínculos continuam editáveis.

## Cheque especial e limite

`limitUsage` (puro) devolve `{ kind, limit, used, available, excess }` e nunca bloqueia (RN-04):

- `CHECKING`/`BUSINESS`: `position = cleared + pending`; `used = min(max(0,-position), overdraftLimit)`; `excess = max(0,-position-overdraftLimit)`; `available = max(0,position) + (overdraftLimit - used)`.
- `CREDIT_CARD`: `used = min(max(0,-(cleared+pending+planned)), creditLimit)`; `available = creditLimit - used`.
- Demais tipos: `kind = 'NONE'`; saldo negativo gera `NEGATIVE_BALANCE_UNEXPECTED`.

Avisos devolvidos em `warnings[]`: `OVERDRAFT_USED`, `OVERDRAFT_LIMIT_EXCEEDED`, `CREDIT_LIMIT_EXCEEDED`, `NEGATIVE_BALANCE_UNEXPECTED`. Ambos os lançamentos que estouram o limite são gravados.

## Transferências (ADR-004)

Par de lançamentos ligados por `transferId` (UUID v4), uma perna por conta (`@@unique([transferId, accountId])`), criados, editados, mudados de status e apagados juntos, na mesma transação do banco.

- Editar valor/data/descrição/status de uma perna propaga à outra (valor com sinais opostos). Trocar `accountId` ou `kind` de uma perna é proibido (`LEDGER_TRANSFER_ACCOUNT_IMMUTABLE`, `LEDGER_TRANSFER_KIND_IMMUTABLE`): apague e recrie.
- Conciliar (`RECONCILED`) afeta só a perna informada (a conciliação é por conta); depois disso o par fica travado para valor/data/status/exclusão.
- Cartão de crédito não pode ser origem de `TRANSFER`; pagamento de fatura usa `CARD_PAYMENT` (F1-03).
- Contas arquivadas só aceitam `ADJUSTMENT`.

## Cache `AccountBalance` e concorrência

- Toda mutação roda em uma única transação interativa: grava/atualiza/apaga lançamentos e aplica deltas por **incremento atômico** (`upsert` com `increment`; nunca ler-somar-gravar). `version` incrementa a cada alteração de saldo.
- Deltas por conta são aplicados em ordem de `accountId` para evitar deadlock entre transferências em sentidos opostos.
- **Regra de lock por linha (RN, FC2-F1-01 ciclo 1):** toda mutação que calcula delta sobre um lançamento existente (`updateTransaction`, `changeTransactionStatus`, `deleteTransaction`) lê o lançamento **e a outra perna do par** por `LedgerTx.lockTxns` (Postgres: `SELECT id FROM transactions WHERE user_id = $1 AND id = ANY($2) ORDER BY id FOR UPDATE`, depois relê o estado commitado). Sem isso, em READ COMMITTED duas requisições simultâneas sobre o mesmo id (duplo clique, retry, bot + UI) calculariam o delta sobre a mesma leitura e o aplicariam duas vezes (cache diverge do ledger sem erro). As linhas do par travam juntas, num único comando e na ordem do `ORDER BY id`, então edições simultâneas em pernas opostas não geram deadlock (40P01). A ordem global de locks é: linhas de `transactions` (ordenadas) e depois `account_balances` (ordem de `accountId`). Quem esperou o lock enxerga o estado já commitado: o segundo `DELETE` recebe `LEDGER_TXN_NOT_FOUND` (404); o segundo `PENDING -> CLEARED` é no-op; PATCHs simultâneos aplicam em série (vence o último).
- `deleteTxns` confere `count === ids.length` (senão aborta com `LEDGER_CONCURRENT_UPDATE`); `P2025` em mutação concorrente e deadlock/serialização persistentes (40P01, 40001, P2034) também viram `LEDGER_CONCURRENT_UPDATE` (409) em vez de 500. Deadlock/serialização refaz a transação inteira **uma vez** antes de falhar (`PrismaLedgerRepository.withTransaction`).
- O `InMemoryLedgerRepository` simula essa semântica (leituras sem lock, locks de linha em `lockTxns`/UPDATE/DELETE/incremento até o fim da transação, desfazer por log, detecção de deadlock) para a aplicação cobrir o caso (`application/concurrency.test.ts`).
- `rebuildAccountBalance` trava a linha do cache, soma o ledger por balde (`groupBy`) e substitui os três campos; é idempotente e devolve `drifted`.
- `userLocked` (ADR-024): edições manuais registram os campos; `updateTransaction(..., { actor: 'SYSTEM' })` ignora campos travados e devolve `skippedFields`.
- Escrever em `transactions`/`account_balances` fora de `ledger/infra` é proibido (guard em `tests/guards/ledger-boundaries.test.ts`).

## API para módulos consumidores

Contas, cartões, renda, dívidas, importação e demais módulos **nunca** escrevem em `transactions`/`account_balances`: usam a API pública do ledger (FC2-F1-09). O guard `tests/guards/ledger-boundaries.ts` barra (a) qualquer escrita nessas tabelas fora de `ledger/infra`, inclusive via handle transacional e SQL cru em várias linhas, e (b) imports de `ledger/{application,infra,domain,http}` fora do módulo.

### Pontos de entrada

| import                            | conteúdo                                                                                                                                                                                                         |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@/server/modules/ledger`         | `createLedgerService`, `runInTransaction`, tipos (`LedgerUnitOfWork`, `TransactionHandle`, inputs/resultados), `LedgerError`, `LEDGER_ERROR_CODES`, `prismaClientOf`, `memoryTxOf`, `onRollback`, `mapErrorToHttp` |
| `@/server/modules/ledger/service` | `getLedgerService()`: instância ligada ao Prisma real (separada para não carregar o banco em testes em memória)                                                                                                  |
| `@/server/modules/ledger/testing` | `InMemoryLedgerRepository`, `makeLedgerEnv`, `day`, `expectCacheMatchesLedger`... (só em `*.test.ts`/`test-helpers.ts`)                                                                                          |

Rotas em `src/app/**` ainda podem usar `ledger/http/*` e `ledger/infra/ledger-service` (handlers do próprio ledger).

### Vínculos opcionais

`createTransaction` aceita, além dos campos de sempre, `statementId`, `statementKey` (`AAAA-MM`), `refundOfId`, `seriesId`, `occurrenceKey`, `importBatchId`, `importHash`, `categorySource` (`USER|RULE|MERCHANT|LLM|PARSER|IMPORT`) e `aiConfidence` (0-100). `createTransfer` aceita `outgoing: {...}` e `incoming: {...}` com os mesmos campos, por perna. Todos são nulos por padrão e voltam em `LedgerTxn`.

- Validação: formato (`LEDGER_INVALID_LINK`, 400); fatura/série/lote existem **e são do usuário** e o lançamento original de `refundOfId` existe (`LEDGER_LINK_NOT_FOUND`, 404); `occurrenceKey` e `importHash` são únicos por usuário (`LEDGER_DUPLICATE_KEY`, 409, `details.field`).
- Regras de fatura, série, importação e categorização continuam nos módulos donos; o ledger só grava e valida dono/formato.
- `setTransactionLinks(ctx, id, links, { actor? })` altera só vínculos de um lançamento existente (ex.: mover compra de fatura; `null` limpa). Não muda saldo e vale para `RECONCILED`. Devolve o `LedgerTxn` mais `skippedFields`. O `actor` controla o lock do vínculo de fatura (ADR-024), chave `userLocked.statement`:
  - `actor: 'USER'` (ação manual): se o patch traz `statementId`/`statementKey` (inclusive `null`), grava `userLocked.statement = true`. Mantém os outros locks do lançamento.
  - `actor: 'SYSTEM'` (sync de status/fatura, engines): se `userLocked.statement` estiver ligado, **não** altera `statementId`/`statementKey` e os devolve em `skippedFields`; os demais vínculos do mesmo patch são aplicados. Se nada sobrar para aplicar, não grava nem emite evento.
  - sem `actor`: neutro (compatível com a versão anterior: grava o patch, não trava nem respeita lock).
  Fluxo de cartões (F1-03): mover manualmente = `{ actor: 'USER' }`; `syncCardStatuses` = `{ actor: 'SYSTEM' }`, o lançamento movido pelo usuário permanece na fatura escolhida.
- `listTransactions` ganhou os filtros `statementId`, `seriesId`, `refundOfId`, `kind`, `categoryId`, `status` único **ou array** (`IN`; array vazio não casa com nada) e `occurrenceKeyPrefix` (prefixo de `occurrenceKey`, ex.: `<seriesId>:`; parametrizado, `%`, `_` e a barra invertida valem como texto literal; escopo por `userId`).

### Unit of work: `ledger.runInTransaction(ctx, fn)`

```ts
runInTransaction<T>(
  ctx: { userId: string },
  fn: (uow: LedgerUnitOfWork) => Promise<T>,
  options?: { timeoutMs?: number },
): Promise<T>
```

A transação interativa do Prisma expira em **15 s** por padrão. `options.timeoutMs` alonga só a transação daquela chamada; é para operação em massa que precisa ser atômica (hoje, apenas o recálculo de faturas dos cartões, com 120 s). Operação idempotente deve preferir lotes, cada um na sua transação (como o `syncCardStatuses`). O repositório em memória ignora a opção.

`fn` roda numa única transação de banco. `uow` expõe as operações do ledger (todas com o lock por linha e a ordem global `transactions` ordenado → `account_balances` por `accountId`) e `uow.tx`, o **handle opaco** da transação, para o repositório do outro módulo escrever as tabelas dele na mesma transação. Se `fn` lançar, desfaz tudo (ledger e módulo consumidor).

`LedgerUnitOfWork`: `createTransaction(input)`, `createTransfer(input)`, `updateTransaction(id, input, opts?)`, `deleteTransaction(id)`, `changeTransactionStatus(id, to)`, `setTransactionLinks(id, links, opts?)`, `lockOccurrenceKeys(keys)`, `upsertPlannedByOccurrenceKey(input)`, `upsertPlannedBatch(inputs)`, `openAccountBalance(accountId)` e leituras que enxergam as escritas da própria transação: `getAccountPosition(id)`, `findTransaction(id)`, `findTransactionByOccurrenceKey(key)`, `findTransferLegs(transferId)`, `listTransactions(filter?)`. As mesmas operações existem fora de unit of work em `LedgerService` (cada uma na sua transação).

Regras da `fn`:

1. **Idempotente e sem efeito externo.** Em deadlock/serialização (40P01, 40001, P2034) o repositório Prisma refaz `fn` **inteira** uma vez, numa transação nova. Nada de HTTP, e-mail, Telegram ou escrita fora de `uow.tx`.
2. **Gere ids antes** (`randomUUID()`/cuid fora da `fn`), para a segunda tentativa reproduzir as mesmas chaves.
3. `uow` e `uow.tx` só valem durante a `fn` (usar depois lança erro).
   **Não aninhe transações:** chamar `ledger.runInTransaction` ou qualquer método do serviço (`ledger.createTransaction`, `upsertPlannedByOccurrenceKey`...) de dentro da `fn` lança na hora `LedgerError` `LEDGER_NESTED_TRANSACTION` (detectado por `AsyncLocalStorage` nos dois repositórios, sem esperar timeout) e a transação externa desfaz. Dentro da `fn` use sempre `uow.*`. O `afterLedgerMutation` roda depois do commit, fora do escopo, e pode chamar o ledger.
4. `afterLedgerMutation` dispara uma vez, depois do commit (nunca em transação desfeita); falha no hook não desfaz nada.
5. Erros do ledger são `LedgerError` (`code` estável); erros do banco do módulo consumidor propagam e desfazem a transação. Chave duplicada (`occurrenceKey`/`importHash`) vira `LEDGER_DUPLICATE_KEY` **no ponto da operação** (`uow.createTransaction`, `uow.setTransactionLinks`...), nos dois repositórios, e não só na saída de `runInTransaction`. No Postgres a transação já está abortada depois desse erro: deixe-o propagar (não continue a `fn` engolindo o erro).
6. **Ordem de locks dentro da `fn`** (a ordem global é advisory de `occurrenceKey` → linhas de `transactions` → `account_balances` por `accountId`):
   - chame `upsertPlanned*` **antes** de outras escritas do ledger na mesma `fn`; ou, se precisar escrever antes, chame `uow.lockOccurrenceKeys([...chaves])` logo no começo da `fn`, que adquire os advisory locks antecipadamente (ordem crescente, idempotente, aceita as chaves que a `fn` vai usar em `upsertPlanned*`). Escrever no ledger e só depois chamar `upsertPlanned*` inverte a ordem (saldo → advisory) e, sob contenção com outro `upsertPlanned*` na mesma chave, pode dar deadlock (o repositório refaz uma vez e depois devolve `LEDGER_CONCURRENT_UPDATE`).
   - trave as linhas do **seu** módulo (ex.: a fatura, `SELECT ... FOR UPDATE` por `prismaClientOf(uow.tx)`) **antes** de chamar o ledger, e sempre na mesma ordem entre use-cases.

### Como o repositório de outro módulo recebe o handle

O use-case do módulo abre a unit of work e passa `uow.tx` aos repositórios como parâmetro opcional (`tx?: TransactionHandle`). Prisma:

```ts
import { prismaClientOf, type TransactionHandle } from '@/server/modules/ledger'

class PrismaCardsRepository {
  constructor(private readonly client: PrismaClient) {}
  async insertPurchase(row: NewCardPurchase, tx?: TransactionHandle) {
    const db = tx ? prismaClientOf(tx) : this.client // mesmo Prisma.TransactionClient do ledger
    return db.cardPurchase.create({ data: row })
  }
}
```

Em memória (testes), o repositório do módulo registra o `undo` das próprias escritas e participa do rollback conjunto (callbacks rodam em ordem inversa, junto com o rollback do ledger):

```ts
import { onRollback, type TransactionHandle } from '@/server/modules/ledger'

class InMemoryCardsRepository {
  readonly purchases = new Map<string, PurchaseRow>()
  async insertPurchase(row: PurchaseRow, tx?: TransactionHandle) {
    this.purchases.set(row.id, row)
    onRollback(tx, () => this.purchases.delete(row.id)) // no-op com handle do Prisma ou sem handle
  }
}
```

`prismaClientOf(handle)` devolve `ConsumerTransactionClient`: o cliente transacional **sem** os delegates `transaction` e `accountBalance` (proteção estática: `client.transaction` não compila; `$queryRaw`/`$executeRaw` seguem no tipo e o guard barra SQL de escrita nessas tabelas; leia lançamentos por `uow.listTransactions`/`findTransaction`). Lança com handle em memória e `memoryTxOf(handle)` lança com handle do Prisma. O exemplo em memória está testado em `application/unit-of-work.test.ts` (cartões e contas) e o do Prisma em `infra/prisma-ledger-repository.uow.integration.test.ts`.

### `upsertPlannedByOccurrenceKey(ctx, input)` (renda, DAS, séries)

`input` = campos de `createTransaction` sem `status`, com `occurrenceKey` obrigatória (única por usuário, ex.: `<seriesId>:AAAA-MM-DD`, `das:AAAA-MM-DD`). Resultado `{ action, skipped, transaction, position, warnings, skippedFields }`:

| situação                                                  | `action`                            | efeito                                                                                          |
| --------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------- |
| chave não existe                                          | `CREATED`                           | cria `PLANNED` (`source` padrão `RECURRING`), soma em `balancePlanned`                          |
| existe `PLANNED`; valor/data/descrição/conta/kind mudaram (ou categoria, estabelecimento, notas, tags ou vínculos informados mudaram) | `UPDATED` | atualiza aplicando o delta; campos em `userLocked` ficam e voltam em `skippedFields` (ADR-024) |
| existe `PLANNED`; nada mudou                              | `UNCHANGED`                         |                                                                                                 |
| existe e já não é `PLANNED`                               | `SKIPPED`, `skipped: 'NOT_PLANNED'` | não altera nada (previsto confirmado/conciliado)                                                |

Concorrência: a chave é travada por `pg_advisory_xact_lock(hash(userId, chave))` antes de ler (serializa chamadas na mesma chave, inclusive quando a linha ainda não existe); depois a linha existente é travada por `lockTxns`. Para vários previstos numa transação use `upsertPlannedBatch(inputs)`: trava **todas** as chaves em ordem crescente antes de escrever (um laço de upserts individuais pode dar deadlock com execuções de chaves cruzadas). O advisory lock vem antes dos locks de linha na ordem global. Confirmar o recebimento (valor/data reais) é `updateTransaction(id, { amount, date, status: 'CLEARED' })`.

Campos opcionais de `input` (`categoryId`, `merchantId`, `notes`, `tags`, `seriesId`, `statementId`, `statementKey`, `refundOfId`, `importBatchId`, `importHash`, `categorySource`, `aiConfidence`): `undefined` não toca o campo existente; `null` limpa; valor diferente do atual atualiza, via `updateTransaction`/`setTransactionLinks` com `actor: 'SYSTEM'`, então `userLocked` vence (inclusive `statement`). Se `categoryId` está travado pelo usuário, `categorySource` e `aiConfidence` também ficam como estão. A `occurrenceKey` é a identidade e nunca muda.

### `openAccountBalance(accountId)`

Cria a linha zerada de `AccountBalance` (idempotente e seguro sob concorrência: `INSERT ... ON CONFLICT DO NOTHING`); não altera linha existente; devolve a `AccountPosition`. A conta precisa existir e ser do usuário (`LEDGER_ACCOUNT_NOT_FOUND`), podendo ter sido criada milissegundos antes, na mesma transação.

### Exemplos

**Contas (F1-02): conta + saldo + saldo inicial atômicos**

```ts
const accountId = randomUUID()
await ledger.runInTransaction(ctx, async (uow) => {
  await accountsRepo.insert({ id: accountId, userId: ctx.userId, ...fields }, uow.tx)
  await uow.openAccountBalance(accountId)
  if (openingBalance !== 0) {
    await uow.createTransaction({
      accountId,
      kind: 'ADJUSTMENT',
      amount: openingBalance, // assinado; só ADJUSTMENT
      date: openingDate,
      description: 'Saldo inicial',
      excludeFromBudget: true,
    })
  }
  return uow.getAccountPosition(accountId)
})
```

Em memória, o repositório de contas deve tornar a conta visível ao ledger (`ledgerRepo.addAccount(...)`/`ledgerRepo.accounts`) e registrar o `undo` com `onRollback`.

**Cartões (F1-03): compra parcelada, pagamento de fatura, estorno**

```ts
// compra em 3x: um lançamento por parcela, cada um na sua fatura, mais as tabelas do módulo
const purchaseId = randomUUID()
await ledger.runInTransaction(ctx, async (uow) => {
  await cardsRepo.insertPurchase({ id: purchaseId /* ... */ }, uow.tx)
  for (const p of installments) {
    const t = await uow.createTransaction({
      accountId: cardId,
      kind: 'EXPENSE',
      amount: p.amount,
      date: p.date,
      description,
      statementId: p.statementId,
      statementKey: p.statementKey,
    })
    await cardsRepo.insertInstallment({ purchaseId, number: p.number, transactionId: t.transaction.id }, uow.tx)
  }
})

// pagamento de fatura: par CARD_PAYMENT, vínculo só na perna do cartão (destino)
await ledger.runInTransaction(ctx, async (uow) => {
  await uow.createTransfer({
    kind: 'CARD_PAYMENT',
    sourceAccountId: checkingId,
    destinationAccountId: cardId,
    amount,
    date,
    description: 'Pagamento da fatura',
    incoming: { statementId, statementKey },
  })
  await cardsRepo.updateStatementPaid(statementId, amount, uow.tx)
})

// estorno: INCOME positivo no cartão com refundOfId = id do original
// mover compra para outra fatura (ação do usuário): trava o vínculo contra o sync automático
// uow.setTransactionLinks(id, { statementId, statementKey }, { actor: 'USER' })
// sync de faturas (engine): respeita o lock; lançamento movido fica onde o usuário o pôs
// uow.setTransactionLinks(id, { statementId, statementKey }, { actor: 'SYSTEM' })
```

**Renda (F1-06): previsto idempotente**

```ts
await ledger.runInTransaction(ctx, (uow) =>
  uow.upsertPlannedBatch(
    events.map((e) => ({
      accountId: rule.destinationAccountId,
      kind: 'INCOME' as const,
      amount: e.totalCents,
      date: e.paymentDate,
      description: 'Renda prevista',
      categoryId,
      occurrenceKey: `${rule.id}:${e.dateKey}`,
    })),
  ),
)
// recebimento: ledger.updateTransaction(ctx, id, { amount: received, date: receivedDate, status: 'CLEARED' })
```

**Dívidas (F1-05): pagar parcela**

```ts
await ledger.runInTransaction(ctx, async (uow) => {
  const parcel = await uow.createTransaction({
    accountId,
    kind: 'EXPENSE',
    amount: installmentCents,
    date,
    description,
    categoryId,
  })
  if (lateFee > 0) {
    await uow.createTransaction({ accountId, kind: 'FEE', amount: lateFee, date, description: 'Multa' })
  }
  if (lateInterest > 0) {
    await uow.createTransaction({ accountId, kind: 'INTEREST', amount: lateInterest, date, description: 'Juros' })
  }
  await debtsRepo.markInstallmentPaid({ loanId, number, transactionId: parcel.transaction.id }, uow.tx)
})
```

## Estorno, reembolso e gasto estornado (FC2-EX-22)

Regra única em `src/server/modules/reports/domain/refund.ts`.

- **É devolução** (`isRefund`), nesta ordem: entrada `INCOME` ou `ADJUSTMENT` positiva com vínculo (`refundOfId` ou partes), enquanto o vínculo existir, mesmo sem tags; ajuste com a tag `estorno`; entrada com as tags `estorno` e `pix`, com ou sem vínculo, em qualquer conta; crédito `INCOME` em cartão. Sem vínculo, crédito de pagamento de fatura não é, e `INCOME` fora do cartão sem as tags é renda.\n- Flex, renda MEI e categorias da edição usam `isDeclaredRefund`, a mesma regra sem o último item: o `INCOME` no cartão sem vínculo e sem tags abate os relatórios e não abate o Flex.
- **Reembolso**: estorno com as tags `estorno` e `pix`. O papel é decidido só pelas tags; Pix gravado como renda comum não é reconhecido.
- **Origem do reembolso** (`pixOrigin`): começo da descrição original do banco (`rawDescription`; sem ela, a atual), sem diferenciar caixa, acento ou espaços. "Reembolso recebido pelo Pix" é `empresa`; "Transferência recebida pelo Pix" é `pessoa`; o resto é `indefinido`. O selo é "Reembolso" nos três.
- **Nunca é renda**: abate o gasto uma única vez.
- Desconto de antecipação de parcela (`occurrenceKey` `advance:`) não tem papel, selo nem vínculo manual.

**Vínculo**: grava só o vínculo, inclusive em lançamento ou período conferido (não exige `permitirPeriodoConferido`). Exige mesmo dono; alvo `EXPENSE`, `FEE` ou `INTEREST`, negativo, fora de transferência e não previsto. Não muda valor, data, conta, tipo, situação, saldo, fatura nem limite do cartão. Ligado a tarifa ou juros não abate o Flex nem os relatórios por categoria e natureza, que não contam o gasto original; a análise conta os dois.\n\nCom vínculo, mudar o tipo ou o sentido do lançamento é recusado (desvincular antes); tirar tags não desfaz o vínculo.

- **Estorno comum**: um gasto, valor inteiro, na mesma conta, por `Transaction.refundOfId` (o mesmo da importação). Não se divide.
- **Reembolso**: uma ou várias partes em `refund_allocations` (`refundId`, `expenseId`, `amountCents > 0`), com `refundOfId` nulo; os gastos podem ser de contas diferentes entre si e da conta do reembolso. Reembolso ligado por `refundOfId` antes das partes continua valendo e passa para a tabela na primeira edição (repetir o que já está ligado não grava).
- **Tetos**: a soma das partes não passa do valor do reembolso; para cada gasto, partes de reembolsos mais estornos por `refundOfId` não passam do valor dele. Vale também para o estorno de compra no cartão e para o desconto de antecipação.
- **Valor**: reduzir o gasto abaixo do que está ligado, reduzir o reembolso abaixo da soma das partes ou aumentar um estorno ligado por `refundOfId` além do que cabe no gasto é recusado (`LEDGER_INVALID_LINK`).
- Excluir o reembolso apaga as partes dele. Excluir o gasto com parte é recusado (`LEDGER_INVALID_LINK`); excluir compra no cartão com estorno ou reembolso ligado também (`PURCHASE_HAS_REFUNDS`). Desfazer importação mantém o gasto ligado a devolução de outro lote. Excluir um gasto comum ligado só por `refundOfId` continua permitido e solta o estorno. Lançamento com parte, de qualquer lado, não é convertido em transferência nem absorvido por previsto.

**Leitura única** (`refundParts` em `reports/domain/refund.ts`): havendo linhas em `refund_allocations`, são elas; senão, `refundOfId` vira uma parte com o valor inteiro (limitado ao valor do gasto); senão, nenhuma. Flex, relatórios, teto, tools e telas passam por ela.

**Um só caminho**: um lançamento nunca tem `refundOfId` e partes ao mesmo tempo. Gravar `refundOfId` em quem tem partes é recusado (`LEDGER_INVALID_LINK`); ligar por partes limpa o `refundOfId` na mesma transação. Se os dois existirem, valem só as partes.

**Mês do abatimento**: sempre o da devolução. Vincular não muda o mês do gasto nem fatura, limite ou saldo; no mês da devolução o abatimento passa para a categoria do gasto.

**Categoria do abatimento** (`abatementCategory`, único critério de relatórios, análise, Flex e totais): toda parte ligada, de reembolso dividido ou de estorno comum por `refundOfId`, abate na categoria e na natureza (Must/Need/Want) do gasto dela, mesmo que a devolução tenha categoria própria e mesmo que o gasto esteja sem categoria. A categoria própria só vale para a sobra e para a devolução sem vínculo. O dado não muda: a linha da lista e o detalhe mostram a categoria própria do lançamento (sem ela, a do gasto, quando é uma só).\n\n**Como soma**: cada parte segue também a exclusão do orçamento do gasto (no Flex, parte de ocorrência de série fica fora). A sobra (`faltaLigar` = valor menos a soma das partes) nunca é renda, entra nos relatórios e no Flex do mesmo jeito e uma vez em "Estornos e reembolsos". Esse total é a soma das partes mais a sobra, menos as partes de gastos fora do orçamento. O lançamento conta uma vez nas contagens. No fluxo de caixa entra inteiro, na data e conta dele. Estorno de gasto fora do orçamento continua na lista de lançamentos, sem entrar nos totais.\n\n**Rotina de pares** (`refund-match.ts`): mesma conta, mesmo valor, estorno no dia ou até 10 dias depois, gasto com espaço. Descrição: 2 quando o nome normalizado é o mesmo, 1 quando um contém o outro (5 letras ou mais), 0 caso contrário. Só a melhor nota liga. É dúvida quando há mais cobranças que estornos sem nada que as distinga (`varias-cobrancas`) ou quando as candidatas têm nota 0 (`descricao-diferente`). A simulação vem primeiro.

**Reembolso de empresa** (lista própria): gasto de mesmo valor, em qualquer conta, no dia ou até 10 dias antes, com espaço. Par claro é um candidato só; o nome da empresa (trecho após o "Pix -") apenas desempata. Vários candidatos ou um gasto disputado por dois reembolsos viram dúvida; nenhum, sem par. Só grava quando o par vem em `pairs`, como parte pelo valor inteiro. `pessoa` nunca recebe sugestão.

**Reembolso sem prefixo** (`indefinido`, FC2-EX-23): gasto da mesma conta, mesmo valor, mesmo dia, com espaço e mesma contraparte (`sameCounterparty`: o nome inteiro do reembolso, sem o começo do banco e a terminação societária, é o nome do gasto ou aparece nele em palavras inteiras seguidas, aí com 5 caracteres ou mais; o nome vai até o primeiro " - "). Só um gasto que combine, não disputado e fora das outras sugestões, vira par em `reembolsosDeEmpresa` (`mesma-contraparte-mesmo-dia`); senão continua só em `reembolsosALigar`. Só grava em `pairs`.

## Códigos de erro (contrato público)

| código                                                                                          | HTTP |
| ----------------------------------------------------------------------------------------------- | ---- |
| `LEDGER_INVALID_SIGN`, `LEDGER_ZERO_AMOUNT`, `LEDGER_AMOUNT_OUT_OF_RANGE`, `LEDGER_INVALID_DATE`, `LEDGER_INVALID_KIND`, `LEDGER_SAME_ACCOUNT`, `LEDGER_USE_TRANSFER`, `LEDGER_CARD_TRANSFER_SOURCE`, `LEDGER_EMPTY_PATCH`, `LEDGER_INVALID_INPUT`, `LEDGER_INVALID_LINK`, `RECON_DATE_IN_FUTURE` | 400 |
| `LEDGER_ACCOUNT_NOT_FOUND`, `LEDGER_TXN_NOT_FOUND`, `LEDGER_CATEGORY_NOT_FOUND`, `LEDGER_MERCHANT_NOT_FOUND`, `LEDGER_LINK_NOT_FOUND`, `RECON_NOT_FOUND` | 404 |
| `LEDGER_RECONCILED_LOCKED`, `LEDGER_INVALID_STATUS_CHANGE`, `LEDGER_TRANSFER_ACCOUNT_IMMUTABLE`, `LEDGER_TRANSFER_KIND_IMMUTABLE`, `LEDGER_TRANSFER_PAIR_BROKEN`, `LEDGER_ACCOUNT_ARCHIVED`, `LEDGER_CONCURRENT_UPDATE`, `LEDGER_DUPLICATE_KEY`, `LEDGER_NESTED_TRANSACTION`, `RECON_DATE_BEFORE_LAST`, `RECON_ADJUSTMENT_MOVED`, `RECON_NOT_LATEST`, `LEDGER_RECONCILED_PERIOD` | 409 |

Corpo de erro: `{ error, code }` (validação Zod: `code: 'VALIDATION_FAILED'` com `details`; sessão: 401 `UNAUTHORIZED`).

## Rotas

| rota                                | uso                                                                        |
| ----------------------------------- | -------------------------------------------------------------------------- |
| `POST /api/transactions`            | cria lançamento (`kind` em EXPENSE/INCOME/FEE/INTEREST/ADJUSTMENT)         |
| `GET /api/transactions`             | lista (`from`, `to`, `accountId`, `status`, `q`, `cursor`, `limit` até 100) |
| `GET /api/transactions/[id]`        | detalhe (`getTransaction(ctx, id)`; `LEDGER_TXN_NOT_FOUND` se não for do usuário) |
| `PATCH /api/transactions/[id]`      | edita (propaga em pares)                                                   |
| `DELETE /api/transactions/[id]`     | apaga (par inteiro)                                                        |
| `POST /api/transactions/[id]/status` | muda o status `{ status }`                                                 |
| `POST /api/transfers`               | cria transferência atômica                                                 |

Todas chamam `requireAuth()` no handler (além do proxy) e filtram por `userId`; id de outro usuário devolve 404.

## Fora deste módulo

CRUD de contas e regra do saldo inicial (F1-02), faturas/parcelas/pagamento de fatura (F1-03; o ledger só expõe vínculos e unit of work), conferência de saldo, trava e desfazer (em [`reconciliacao.md`](reconciliacao.md)), previstos automáticos e matching (F3/F4).
