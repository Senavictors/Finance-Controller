---
estado: real
fonte: src/server/modules/cards/ (task FC2-F1-03); decisões em ADR-008, ADR-019, ADR-004, ADR-002, ADR-025
ultima-revisao: 2026-12-26
---

# Cartões: faturas, parcelas, pagamento, mover e estorno

O cartão é uma `Account` `CREDIT_CARD` cujo saldo no ledger é **negativo** (dívida). A fatura (`CreditCardStatement`) é um agrupamento dos lançamentos da conta de cartão por `statementId`/`statementKey`. O ledger continua sendo a fonte de verdade (ADR-019): `totalAmount`/`paidAmount`/`status` da fatura são cache, recalculado dentro da mesma transação de cada mutação.

Código: `src/server/modules/cards/{domain,application,infra,http}`. Rotas: `src/app/api/cards/**`, `src/app/api/statements/**`, `src/app/api/purchases/**`, `src/app/api/transactions/[id]/{move-statement,refund}`.

## Ciclo da fatura e `statementKey`

Tudo em dia de calendário ao meio-dia UTC (ADR-002); nenhuma função do domínio lê o relógio ou o fuso do servidor.

- A fatura é identificada por `statementKey = AAAA-MM` do mês de **vencimento** (ADR-008); `@@unique([accountId, statementKey])`. É o contrato com a importação de faturas (F4-02/F4-04): `getStatementCycle`/`getStatementCycleByKey` são exportados em `src/server/modules/cards/index.ts`.
- Compra com data **até o dia de fechamento (inclusive)** entra na fatura que fecha naquele dia; depois, na seguinte (`closingInclusive = true`, padrão do 1.x; configurável por parâmetro, ainda sem coluna por cartão).
- `dueDay <= closingDay` (comparação nominal) vence no mês seguinte ao do fechamento; senão, no mesmo mês.
- Dias 29/30/31 são limitados ao último dia de cada mês (fevereiro: 28 ou 29).
- Virada de ano: compra em 20/12 com fechamento dia 10 fecha em 10/01 e, com vencimento dia 17, tem `statementKey` `2027-01`.

| Fechamento | Vencimento | Compra     | Fecha      | Vence      | `statementKey` |
| ---------- | ---------- | ---------- | ---------- | ---------- | -------------- |
| 10         | 17         | 2026-10-05 | 2026-10-10 | 2026-10-17 | `2026-10`      |
| 10         | 17         | 2026-10-10 | 2026-10-10 | 2026-10-17 | `2026-10`      |
| 10         | 17         | 2026-10-11 | 2026-11-10 | 2026-11-17 | `2026-11`      |
| 10         | 17         | 2026-12-20 | 2027-01-10 | 2027-01-17 | `2027-01`      |
| 25         | 5          | 2026-10-05 | 2026-10-25 | 2026-11-05 | `2026-11`      |
| 31         | 10         | 2027-02-20 | 2027-02-28 | 2027-03-10 | `2027-03`      |

## Parcelas

- `splitAmountIntoInstallments(total, n)`: o resto vai para as primeiras parcelas (`10000` em 3x = `[3334, 3333, 3333]`); a soma é sempre o total. `amount < installmentCount` => `INSTALLMENT_TOO_SMALL`. Máximo `MAX_INSTALLMENTS = 24`.
- `buildInstallmentSchedule`: a parcela n vence na data da **compra** mais (n-1) meses, sempre ancorada na data original com o dia limitado ao mês (`addMonthsClamped`): compra em 31/01 gera 31/01, 28/02, 31/03, 30/04 (em 2028: 29/02). Corrige o bug do 1.x, em que 31/01 + 1 mês transbordava para 03/03.
- Cada parcela é um lançamento `EXPENSE` negativo no ledger, na fatura do ciclo da data da parcela, ligado 1:1 a um `CardInstallment` (`ledgerTransactionId`).

## Status dos lançamentos de cartão

| Situação                                   | Status    |
| ------------------------------------------ | --------- |
| `date` futura (parcela ainda não chegou)   | `PLANNED` |
| `date <= hoje`, fatura aberta              | `PENDING` |
| fatura já fechada (hoje > `closingDate`)   | `CLEARED` |
| pagamento de fatura com data futura / hoje | `PLANNED` / `CLEARED` |

`syncCardStatuses` promove `PLANNED -> PENDING -> CLEARED` por data, é idempotente (segunda chamada sem mudanças), nunca rebaixa nem toca em `RECONCILED`, e recalcula os totais em lote (uma passada por cartão). O vínculo e a promoção rodam em lotes de 100 lançamentos (`SYNC_BATCH_SIZE`), cada um na sua transação, que trava as faturas do cartão antes de escrever; o recálculo dos totais vem no fim. Assim o sync não é atômico: uma falha no meio mantém o que já foi feito (o cache das faturas fica atrasado) e a próxima execução continua. Também vincula lançamentos sem fatura (`setTransactionLinks` com `actor: 'SYSTEM'`; `userLocked.statement` vence). `listStatements` o chama de forma preguiçosa; o cron diário é da F3-01.

O "usado" do cartão (`cardUsage`, FC2-EX-08 e FC2-EX-09) é a dívida em aberto, calculada dos lançamentos do cartão: o que falta pagar em cada fatura (com as parcelas futuras de compras já feitas), menos faturas com crédito, mais lançamentos ainda sem fatura. Sem crédito a favor e com tudo já vinculado, `usado = soma do em aberto das faturas` (parcelas futuras inclusas). O usado é o valor real, sem teto: acima do limite, `disponível` fica 0 e o que passou vem também em `excess` (`acimaDoLimite` no conector). Ex. sintético: dívida 342,02 com limite 300 dá usado 342,02, disponível 0 e excedente 42,02. Nas telas a barra e o percentual param em 100%. Regras:

- `ADJUSTMENT` sem fatura é acerto de saldo (saldo inicial antigo, importação, conferência) e não conta, positivo ou negativo. Única exceção: a dívida inicial marcada (tag `saldo-inicial`), que conta.
- Estorno (tag `estorno`) sem fatura também não conta (FC2-EX-16): são os importados antes da regra, que continuam sem vínculo e sem alteração. O estorno abate só pela fatura, uma vez.
- Fatura com mais estornos que cobranças (`net < 0`, crédito a favor) abate o em aberto das outras no usado; o usado nunca fica negativo. Pagamento a mais (inclusive quando o estorno chega depois de um pagamento parcial e supera o que faltava) fica como `creditBalance` e não abate as outras.
- Assinatura prevista (`PLANNED` com `seriesId`) de data futura não ocupa limite; quando a data chega, conta.
- `CARD_PAYMENT` e `TRANSFER` sem fatura não contam: pagamento importado sem vínculo com fatura não abate. O mesmo vale para pagamento sem a compra correspondente.

O mesmo número (`getCardUsage`) vai para Cartões, Contas (tela, rota e tools de contas, pelo porto `cardUsage` de `accounts`), `resumo_do_cartao` e o aviso `LIMIT_EXCEEDED` da compra (que **não bloqueia**). A resposta da compra (`position.usage` e o aviso `CREDIT_LIMIT_EXCEEDED`) e a da criação de conta refazem o uso com o mesmo cálculo (`withCardUsage`). Seguem pelo saldo do ledger: o total `cardDebt` das contas (saldo devido hoje) e a posição e os avisos devolvidos direto pelos use-cases do ledger.

## Dívida inicial do cartão ("Saldo anterior", FC2-EX-12)

Cartão criado com saldo inicial negativo grava um `ADJUSTMENT` "Saldo anterior", com a tag reservada `saldo-inicial` (`OPENING_DEBT_TAG`), na fatura **aberta** (ciclo de hoje), criada na mesma transação (`recordOpeningDebt`). Entra uma vez no total, no em aberto, no limite usado e no saldo do cartão; é pago pelo pagar fatura. Fica fora do orçamento e dos relatórios. Data informada de outro ciclo ou futura vira hoje. A tag não é posta nem removida por edição, captura, importação ou regra. O tipo de uma conta com essa linha não muda (excluir a conta recém-criada continua valendo).

O saldo inicial é só a dívida que **não** será lançada nem importada depois: importar as compras da mesma fatura dobra o valor. Cartões anteriores têm ajustes sem a tag e não mudam.

## Estorno importado (FC2-EX-16)

Todo estorno importado num cartão com ciclo configurado (tool de importação ou arquivo) é gravado por `createImportedRefund`, na mesma transação do ledger, já com a fatura:

- a do ciclo da data do estorno;
- a fatura do **ciclo corrente** pela data de hoje (a que ainda não fechou), mesmo que já tenha pagamento ou esteja com em aberto 0, se a do ciclo estiver paga (`paid > 0` e em aberto 0), se o ciclo já fechou **sem nenhuma cobrança** (contando compra, tarifa ou juros do ciclo ainda sem fatura) ou se a data do estorno for futura. O desvio nunca vai para um ciclo futuro, e nenhuma fatura vazia é criada em ciclo fechado. A decisão é uma função de domínio (`refundStatementKey`), usada pela importação e pelo recálculo.

A importação grava os estornos depois dos demais lançamentos do lote, para as cobranças do próprio lote contarem. Entre lotes a ordem importa: estorno importado antes das compras de um ciclo já fechado fica na fatura aberta. O `rebuildCardStatements` trata os estornos por último, com as cobranças já reposicionadas, e uma passada basta. Ele não devolve um estorno a fatura paga, a ciclo fechado sem cobrança nem a ciclo de data futura: o estorno fica onde está (conta em `skipped`) se essa fatura não é futura e está aberta ou tem cobrança; senão vai para a fatura do ciclo corrente, mesmo com pagamento (única exceção à fatura congelada).

### Quando o usado difere do em aberto

Sem crédito a favor, `usado = soma do em aberto de todas as faturas` (mesmo acima do limite). Diferem só com crédito a favor real: fatura com `net < 0`, ou seja, estorno maior que as cobranças da fatura em que entrou (inclusive a fatura aberta ainda sem compras). A sobra abate as outras faturas. Lançamento ainda sem fatura também entra no usado até a sincronização o vincular.

Caso conhecido: estorno maior que o saldo em aberto de uma fatura parcialmente paga (`net >= 0`). O usado continua igual ao em aberto, mas a sobra vira `creditBalance` e não abate as outras faturas.

Fatura corrente já paga que recebe um estorno fica com `paid > net`: em aberto 0 e a sobra em `creditBalance`. Compra nova do mesmo ciclo consome essa sobra (o em aberto é `max(0, total − pago)`, com o estorno dentro do total). Se a fatura fechar sem compras novas, nada é lançado nem transferido: ela aparece como paga, a sobra continua como `creditBalance` nela e não abate as outras nem o limite usado (só abateria se os estornos superassem as cobranças, `net < 0`).

Valor, data, categoria e status não mudam. O `syncCardStatuses` só vincula lançamento sem fatura, então não move o estorno. O recálculo trata a fatura com pagamento como congelada: o estorno já vinculado a ela não sai. Não há `userLocked.statement`, para o desfazer da importação continuar apagando o lançamento; desfeita a importação, o em aberto e o usado (lidos ao vivo) voltam na hora e o cache da fatura na próxima sincronização.

Estornos gravados sem fatura antes desta regra não são vinculados. Cartão sem fechamento ou vencimento recebe o estorno sem fatura, ele não abate o usado e a importação devolve o aviso `CARD_NOT_CONFIGURED` (em `issues` e, no arquivo, em `warnings`; não conta como erro). No Flex e nos relatórios o estorno importado abate o gasto, com ou sem fatura.

Limitações conhecidas:

- Estorno desviado para uma fatura aberta que fecha sem nenhuma compra continua nela até o próximo recálculo, que o leva para o ciclo corrente: o crédito a favor persiste.
- Desfazer só o lote da compra, mantendo o do estorno, deixa o estorno como crédito a favor na fatura dele.
- Estorno antigo importado em um lote anterior ao das compras do ciclo dele fica na fatura aberta; importar as compras depois não o traz de volta.

## Cobrado e previsto (`splitStatement`, FC2-EX-11)

"Previsto" é a recorrência do cartão (`PLANNED` com `seriesId`) de data futura, ainda não cobrada (`isUpcomingRecurrence`, a mesma regra do limite usado). Parcela de compra já feita também é `PLANNED`, mas não tem série: fica no total da fatura dela.

- O que o dono vê (total, em aberto, status, totais do detalhe, pagamento e bloqueios de fatura quitada) conta **só o cobrado**, lido ao vivo dos lançamentos. O previsto vai à parte em `predicted` ("Previsto até o fechamento" na tela, `previstoAteFechamento` nas tools) e em `predictedIds` no detalhe.
- O cache `totalAmount`/`paidAmount`/`status` da fatura continua com **cobrado + previsto**: é o que as projeções de caixa (Disponível, fluxo de caixa, Hoje) leem, e elas seguem contando o previsto.
- A assinatura sai do previsto quando a data chega (a sincronização a promove) ou quando casa com o lançamento real; nos dois casos conta uma vez só.
- Assinatura promovida por data continua candidata ao matching: a cobrança real casa com ela em vez de duplicar (FC2-EX-13; ver `docs/domain/matching-e-transferencias.md`).

## Totais da fatura (`computeStatementTotals`)

- `charges = -Σ amount` de `EXPENSE | FEE | INTEREST | ADJUSTMENT (negativo)`.
- `credits = Σ amount` de `INCOME` (estorno, desconto de antecipação) e `ADJUSTMENT` positivo.
- `net = charges - credits` (pode ser negativo = crédito a favor); é o `totalAmount`.
- `paid = Σ amount` das pernas `CARD_PAYMENT` positivas no cartão ligadas à fatura.
- `open = max(0, net - paid)`; `creditBalance = max(0, paid - net)`.
- O retorno inclui `breakdown` (despesas, tarifas, juros, estornos, pagamentos) para a UI explicar o número.

Status (`getStatementStatus`, com `now` injetado): `OPEN` antes de fechar; `CLOSED` entre fechar e vencer; `OVERDUE` venceu com aberto > 0; `PAID` com total > 0 e aberto = 0, ou fatura fechada sem nada a pagar. Para os **bloqueios** (mover, estornar, antecipar, apagar compra) o critério é "quitada por pagamentos" (`paid > 0 e open = 0`): uma fatura fechada e vazia tem rótulo `PAID`, mas continua aceitando lançamentos movidos pelo usuário.

## Operações

- **Compra** (`createCardPurchase`): uma transação do ledger com `CardPurchase`, `CardInstallment` 1:1 e faturas (criadas com `INSERT ... ON CONFLICT DO NOTHING`, idempotente sob concorrência). Falha na parcela 2 desfaz tudo.
- **Pagamento** (`payStatement`): par `CARD_PAYMENT` (`-X` na origem, `+X` no cartão com `statementId`/`statementKey`); total ou parcial; origem diferente do cartão e que não seja cartão; excedente => `STATEMENT_OVERPAYMENT`; fatura quitada => `STATEMENT_ALREADY_PAID`. A fatura é travada (`SELECT ... FOR UPDATE`) e o aberto é conferido **dentro do lock**, a partir do ledger: pagamentos concorrentes nunca passam do aberto. Devolve `overdraftWarning { willUseOverdraft, usedAfter, excessAfter }` (informa, não bloqueia). Fica fora de orçamento e de receita/despesa (o gasto já foi contado na compra).
- **Estorno** (`refundCardTransaction`): `INCOME` positivo no cartão com `refundOfId`, categoria herdada, na fatura do ciclo da data do estorno (ou `statementKey` informada). **Abate a fatura**. `amount > refundableAmount` => `REFUND_EXCEEDS_ORIGINAL` (estornos concorrentes do mesmo original são serializados). Estorno maior que a fatura vira `creditBalance` informativo: o crédito **não** é rolado como lançamento para a próxima fatura (decisão da F1-03; reavaliar na F3-06).
- **Mover** (`moveTransactionToStatement`): só `EXPENSE | FEE | INTEREST | INCOME` de cartão, para fatura do mesmo cartão (existente ou criável dentro de 1 mês antes / 2 depois do ciclo natural); fatura paga não cede nem recebe (`STATEMENT_PAID`). Não altera `date` nem saldo. Usa `setTransactionLinks(..., { actor: 'USER' })`, que grava `userLocked.statement`, e o sync não devolve o lançamento ao ciclo original. Mover A->B e B->A ao mesmo tempo não gera deadlock (locks de fatura ordenados por id).
- **Antecipação** (`advanceInstallments`): porta do 1.x. As parcelas futuras vão para a data/fatura da antecipação; o desconto vira um `INCOME` (crédito) na fatura corrente, ligado à primeira parcela por `refundOfId` e com `occurrenceKey = advance:<id>`; registra `totalOriginalAmount`, `totalPaidAmount`, `totalDiscountAmount`.
- **Apagar compra** (`deleteCardPurchase`): remove compra, parcelas e lançamentos (via ledger, revertendo o saldo); parcela em fatura quitada => `PURCHASE_HAS_PAID_INSTALLMENTS` (nada muda); estorno registrado => `PURCHASE_HAS_REFUNDS`.
- **Leituras**: `listStatements`, `getStatementDetail` (itens, `totals`, conta sugerida para pagar), `getCardSummary` (limite, usado, disponível, fatura atual, próxima, parcelas ativas).

## Início de ciclo ocupado

`(conta, periodStart)` é único no banco. Depois de uma troca de dias (sem recálculo, ou com fatura congelada), o ciclo de uma fatura nova pode começar no mesmo dia que o de outra já gravada: mesmo fechamento com o vencimento passando para outro mês, ou fechamentos diferentes que caem no mesmo dia em meses curtos. Nesse caso o `periodStart` da fatura nova avança um dia até ficar livre (`firstFreePeriodStart`, `domain/period-start.ts`); fechamento, vencimento e `statementKey` não mudam. A regra vale para todos os use-cases (`ensureStatementsInOrder`), que consultam os inícios ocupados antes de inserir, e para o recálculo.

## Recalcular faturas

`rebuildCardStatements(ctx, { accountId })` (FC2-F1-11) reaplica o ciclo **atual** do cartão às faturas sem pagamento, depois que os dias de fechamento ou vencimento mudam. É uma ação explícita: o `syncCardStatuses` continua sem reatribuir lançamento. Tudo numa única transação do ledger, com timeout de 120 s (`REBUILD_TIMEOUT_MS`).

- **Congelada**: fatura com pagamento (`paid > 0` nos totais ao vivo). Não muda de datas nem ganha ou perde lançamentos.
- **Lançamentos candidatos**: `EXPENSE | FEE | INTEREST | INCOME` (com ou sem fatura) e `ADJUSTMENT` já vinculado, sem `userLocked.statement`, fora de fatura congelada. Cada um vai para a fatura do ciclo da própria data (`setTransactionLinks` com `actor: 'SYSTEM'`, que troca o vínculo existente). Se o destino é uma fatura congelada, o lançamento fica onde está (`skipped`).
- Um estorno registrado com `statementKey` escolhida pelo usuário não grava `userLocked`, então volta para o ciclo da data dele.
- **Datas**: cada fatura não congelada recebe o ciclo da sua `statementKey` com os dias atuais. Como `(conta, periodStart)` é único, as faturas passam por um início provisório antes do definitivo. Se uma fatura congelada já ocupa o início calculado, a aberta começa no primeiro dia livre seguinte.
- **Faturas vazias** não congeladas são apagadas (só se nenhum lançamento aponta para elas; se o número apagado não for o esperado, tudo é desfeito com `CONCURRENT_UPDATE`).
- Cache e status são recalculados; valor, data e saldo não mudam. Rodar de novo devolve `moved = 0`.
- Devolve `{ moved, skipped, statementsUpdated, statementsRemoved, statements }`.

Na tela `Mais > Contas`, ao mudar um dos dias de um cartão aparece "Aplicar os novos dias": "Faturas em aberto" (padrão) chama a rota depois do `PATCH`; "Só as próximas" não recalcula. O cartão ativo com os dois dias tem também a ação "Recalcular faturas" (confirmação em 2 passos), para repetir depois de uma falha. A mensagem informa quantos lançamentos mudaram e, se houver, quantos ficaram na fatura já paga.

## Visão da tela (`getCardOverview`, FC2-F3-06)

`application/card-overview.ts`, exposto na fachada. Entrada: `accountId` e `statementKey` opcional (desconhecida = fatura atual). Roda `syncCardStatuses` do cartão, lê faturas e compras uma vez (reaproveitadas por `getCardSummary`) e faz uma leitura dos lançamentos da conta. `openPrevious` traz as faturas anteriores em aberto (da mais recente à mais antiga) e o total. Só compras com `installmentCount >= 2` entram em parcelas por mês, na parte de parcelas das próximas e nas compras parceladas. Devolve a fatura atual (`id: null` quando o ciclo ainda não tem fatura gravada), próximas (com a parte de parcelas), anteriores, parcelas por mês, compras parceladas (`nextNumber/installmentCount`, valor, término) e os itens e totais da fatura selecionada. Sem rota HTTP.

`groupInstallmentsByStatement` (`domain/installment-months.ts`) soma as parcelas não antecipadas das faturas posteriores à atual. A fatura de cada parcela é a do vínculo do ledger (respeita lançamento movido) e, sem vínculo, a do ciclo (`getStatementCycle`).

## Ordem de locks (concorrência)

Compra de parcelas (antecipar/apagar) -> faturas (`SELECT ... FOR UPDATE` ordenado por id; criação em ordem de `statementKey`) -> ledger (contas por id, ver `ledger.md`). Todo use-case trava a(s) fatura(s) **antes** de chamar o ledger; a transação é a do `ledger.runInTransaction` e o `PrismaCardsRepository` escreve nela por `prismaClientOf(uow.tx)`. Nenhum `prisma.transaction.*` direto em `cards` (guard `ledger-boundaries`).

## Erros (`CardsError.code`)

Validação (400): `INVALID_AMOUNT`, `INVALID_DATE`, `INVALID_BILLING_DAY`, `INVALID_STATEMENT_KEY`, `INVALID_INSTALLMENT_COUNT`, `INSTALLMENT_TOO_SMALL`, `CARD_NOT_CONFIGURED`, `INVALID_PAYMENT_SOURCE`, `NOT_REFUNDABLE`, `REFUND_EXCEEDS_ORIGINAL`, `NOT_A_CARD_TRANSACTION`, `STATEMENT_ACCOUNT_MISMATCH`, `STATEMENT_TARGET_OUT_OF_RANGE`, `INVALID_DISCOUNT`, `INSTALLMENT_NOT_FUTURE`. Não encontrado (404, inclusive ids de outro usuário): `CARD_NOT_FOUND`, `ACCOUNT_NOT_FOUND`, `STATEMENT_NOT_FOUND`, `PURCHASE_NOT_FOUND`, `TRANSACTION_NOT_FOUND`, `INSTALLMENT_NOT_FOUND`. Conflito (409): `STATEMENT_ALREADY_PAID`, `STATEMENT_OVERPAYMENT`, `STATEMENT_PAID`, `PURCHASE_HAS_PAID_INSTALLMENTS`, `PURCHASE_HAS_REFUNDS`, `INSTALLMENT_ALREADY_ADVANCED`, `CONCURRENT_UPDATE`. Erros do ledger (`LedgerError`) passam como estão.

## Rotas

| Método e rota                                | Use-case                       |
| -------------------------------------------- | ------------------------------ |
| `POST /api/cards/[accountId]/purchases`      | `createCardPurchase`           |
| `GET /api/cards/[accountId]/statements`      | `listStatements`               |
| `POST /api/cards/[accountId]/statements/rebuild` | `rebuildCardStatements`    |
| `GET /api/cards/[accountId]/summary`         | `getCardSummary`               |
| `GET /api/statements/[id]`                   | `getStatementDetail`           |
| `POST /api/statements/[id]/payments`         | `payStatement`                 |
| `POST /api/transactions/[id]/move-statement` | `moveTransactionToStatement`   |
| `POST /api/transactions/[id]/refund`         | `refundCardTransaction`        |
| `POST /api/purchases/[id]/advance`           | `advanceInstallments`          |
| `DELETE /api/purchases/[id]`                 | `deleteCardPurchase`           |

Rotas finas: `requireAuth` -> Zod -> use-case -> JSON.

## Fora deste módulo

Tela Cartões (F3-06), importação de fatura PDF e casamento por `statementKey` (F4-02/F4-04), crédito rotativo, juros da fatura e Pix no crédito (F1-05), cron diário (F3-01).
