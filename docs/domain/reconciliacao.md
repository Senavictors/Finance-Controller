---
estado: real
fonte: src/server/modules/ledger/ (reconcile-account, get-balance-as-of, list-reconciliations, domain/reconciliation) e src/app/(app)/mais/contas/reconcile-sheet.tsx (task FC2-F1-04); ADR-019, ADR-025
ultima-revisao: 2026-12-26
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

Ordem de locks (compatível com a global de [`ledger.md`](ledger.md)): advisory lock da `occurrenceKey`, linhas de lançamentos, linha de `account_balances` da conta. Em deadlock o repositório refaz a transação uma vez. A gravação e o desfazer têm limite de 60 s.

Limite conhecido: uma edição que mude **só a data** de um lançamento não altera saldo e por isso não espera o lock da conta. Se cair no meio de uma conferência, a próxima conferência da data corrige o ajuste.

## Persistência e código

Porta `ReconciliationRepository` no módulo `ledger` (Prisma em `infra/`, escrevendo pelo handle da mesma transação; versão em memória para testes). Fachada: `getReconciliationService()` em `@/server/modules/ledger/service`. Rotas em [`../api/accounts.md`](../api/accounts.md). Tools: `conferir_saldo`, `listar_conferencias`, `desfazer_conferencia`, `listar_suspeitos_da_conferencia`, `listar_lancamentos_travados` (as três últimas em `tools/domains/conferencia.ts`; dependem de ligação no registro).

## Trava

Gravar a conferência (`MATCHED` ou `ADJUSTED`) marca `RECONCILED` os `CLEARED` da conta com `date <= asOfDate`, incluindo o ajuste; a linha guarda `reconciledIds` e `reconciledCount`. A prévia não trava. `PENDING` e `PLANNED` ficam como estão (no cartão, a compra promovida depois não é travada retroativamente). O saldo não muda.

| em lançamento travado | |
| --- | --- |
| recusado (`LEDGER_RECONCILED_LOCKED`) | valor, data, conta, tipo, status, exclusão (também pela perna de uma transferência) |
| permitido | categoria, descrição, tags, notas, estabelecimento, data de postagem, `excludeFromBudget`, vínculos |

Repetir a conferência da mesma data destrava só o ajuste quando precisa regravá-lo. Além da trava por lançamento há a trava por período (abaixo).

## Trava por período (FC2-EX-19)

A última conferência não desfeita de uma conta fecha o período até a data dela, **inclusive**. É recusada (`LEDGER_RECONCILED_PERIOD`, 409) a gravação que muda o **saldo comparável** da conta na data conferida, pela mesma função que a conferência usa (`countsInComparison`, em `domain/reconciliation.ts`). Cada conta afetada é checada contra a própria conferência.

| operação em lançamento com data no período | conta comum | cartão |
| --- | --- | --- |
| criar, excluir ou mudar valor de `CLEARED`/`RECONCILED` | exige liberação | exige liberação |
| criar, excluir ou mudar valor de `PENDING` | livre | exige liberação |
| criar, excluir ou mudar valor de `PLANNED` | livre | livre |
| `PENDING` para `CLEARED` e o inverso | exige liberação | livre (já contava) |
| `PLANNED` para `CLEARED` e o inverso | exige liberação | exige liberação |
| `PLANNED` para `PENDING` e o inverso | livre | exige liberação |
| mover para dentro ou fora do período, ou de conta (situação que conta) | exige liberação | exige liberação |

- "Situação que conta": conta comum, `CLEARED` e `RECONCILED`; cartão, também `PENDING`. As recusas próprias de lançamento travado (acima) continuam valendo.
- **Exceção pedida pelo dono:** `PLANNED` fica sempre fora da trava, mesmo no cartão, onde a conferência o soma. Um previsto retroativo em cartão muda o valor comparado **sem recusa nem aviso**.
- Sempre livres: categoria, descrição, tags, notas e estabelecimento; mudança de data que continua dentro do período (o saldo na data conferida não muda).
- A regra é pura (`ledger/domain/period-lock.ts`) e aplicada em `ledger/application/period-guard.ts`, no fim da transação, sobre o efeito líquido: apagar e recriar o mesmo lançamento (matching, revisão) não é recusado.
- Liberação: `runWithPeriodGate({ allowReconciledPeriod: true }, fn)`, usado pelas tools (`permitirPeriodoConferido`) e pelas rotas (cabeçalho `x-permitir-periodo-conferido: true`). O retorno traz a diferença causada no saldo da data, por conta.
- `conferir_saldo` e o desfazer dela são isentos.
- Nunca recusam, mas informam: desfazer importação, desfazer captura, confirmação automática de recorrências (`periodoConferido` no retorno do job) e matching automático. A promoção de situação por data na fatura do cartão é isenta (a conferência do cartão já soma todas as situações).
- Tela: o aviso depois de gravar traz conta, data e a diferença em reais. A exclusão adiada recusada identifica o lançamento (descrição e data) no diálogo e no erro. Se a página fechar antes da resposta, a exclusão não acontece e a linha volta sem aviso.
- Importação: os itens do período vão em `reconciledPeriodEntries` (no máximo 100; total em `reconciledPeriodTotal`), nunca como erro por linha, inclusive se a conferência acontecer durante a gravação. Duplicado forçável aparece na simulação com `needsForce`: só entra forçado **e** liberado. As conferências das contas do lote são carregadas numa consulta só; o ledger ainda confere cada gravação dentro da transação.

## Desfazer

`undoReconciliation({ accountId, reconciliationId | asOfDate })`, numa única transação: só a última ativa da conta (`RECON_NOT_LATEST`); destrava o que ela travou, apaga o ajuste que ela criou, marca `UNDONE`. O período passa a ser o da conferência anterior ainda ativa, se houver. Repetir devolve `alreadyUndone: true` sem gravar. Conferência anterior a esta trava não tem ids: só o ajuste é apagado.

## Suspeitos

`findSuspects({ accountId, asOfDate, bankBalance })` (domínio puro `domain/suspects.ts`), só leitura. O período anterior à conferência ativa anterior não é reexaminado (pendentes e previstos entram sempre). Ordem:

1. `EXACT_MATCH_PENDING`: pendente ou previsto de valor igual à diferença.
2. `SAME_SIGN_PENDING_SUM`: 2 ou 3 pendentes que somam a diferença (até 40 candidatos).
3. `POSSIBLE_DUPLICATE`: mesmo valor e descrição, até 1 dia de distância.
4. `EXACT_AMOUNT`: efetivado de valor igual à diferença.
5. `FUTURE_DATED`: efetivado até 5 dias depois da data.
6. `OVERDUE_PENDING`: pendente ou previsto com data anterior à conferida.
7. `MISSING_ENTRY_HINT`: quando nada de 1 a 5 explica.

Até 10 itens por tipo.

## Limites

O ajuste de cartão não entra em nenhuma fatura (`statementId` nulo): a soma das faturas pode divergir da dívida da conta. Lançamento marcado `RECONCILED` à mão (rota de status), sem conferência, não é destravado pelo desfazer.
