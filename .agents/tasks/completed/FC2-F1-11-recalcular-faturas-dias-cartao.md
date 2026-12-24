---
id: FC2-F1-11
title: Recalcular faturas quando os dias do cartão mudam
status: completed
type: feature
phase: F1
wave: 4
owner: dominio-financeiro
depends_on: [FC2-F1-03, FC2-F1-02]
created_at: 2026-12-23
updated_at: 2026-12-24
affected_modules: [cards, ledger, accounts, app-mais]
related_use_cases: [rebuildCardStatements]
related_adrs: [ADR-008, ADR-019, ADR-025]
---

# FC2-F1-11 — Recalcular faturas quando os dias do cartão mudam

## Contexto
Descoberta durante a FC2-F3-06/FC2-F1-04 (2026-12-23). Na carga do histórico (FC2-EX-01) os cartões foram criados com valores provisórios (limite, dia de fechamento e dia de vencimento). O dono vai corrigir esses valores em `Mais > Contas` (o formulário já edita `creditLimit`, `closingDay` e `dueDay`, FC2-F1-02).

## Problema
`syncCardStatuses` (FC2-F1-03) vincula cada lançamento de cartão à fatura do ciclo da própria data e, por decisão de projeto, **nunca reatribui** um lançamento que já tem fatura; as linhas de `credit_card_statements` guardam `periodStart`, `periodEnd`, `closingDate` e `dueDate` calculados com os dias antigos. `updateAccount` só devolve o aviso `STATEMENT_DAYS_CHANGED`. Resultado: depois de corrigir os dias, as faturas já criadas continuam com o ciclo provisório e a tela de Cartões mostraria fechamento, vencimento e composição errados.

## Objetivo
Um use-case explícito `rebuildCardStatements` no módulo `cards` que reaplica o ciclo atual do cartão às faturas que ainda não receberam pagamento, e um caminho na tela `Mais > Contas` para acioná-lo ao salvar novos dias.

## Fora de escopo
- Mudar o comportamento padrão do `syncCardStatuses` (ele continua sem reatribuir).
- Faturas que já têm pagamento (`CARD_PAYMENT` vinculado): ficam como estão.
- Mudança de schema (não criar migration; se faltar algo, parar e relatar).
- A tela de Cartões (FC2-F3-06) e a conciliação (FC2-F1-04).

## Comportamento esperado
`rebuildCardStatements(ctx, { accountId })`, numa única transação do ledger (`runInTransaction`), com todas as faturas do cartão travadas antes de qualquer escrita (mesma ordem de locks do `syncCardStatuses`):
1. Carrega o cartão configurado (`loadCard`; `CARD_NOT_FOUND`/`CARD_NOT_CONFIGURED` como hoje).
2. Classifica cada fatura existente: **congelada** se tem pagamento (`paid > 0` nos totais ao vivo) e **reciclável** caso contrário.
3. Para cada lançamento do cartão que pertence a uma fatura (kinds `EXPENSE`, `FEE`, `INTEREST`, `INCOME`; `ADJUSTMENT` só se já estava vinculado), que está numa fatura reciclável ou sem fatura, e que **não** tem `userLocked.statement`: calcula a chave do ciclo da própria data com os dias atuais (`getStatementCycle`) e, se for diferente da atual, vincula à fatura dessa chave (criando-a se faltar) via `setTransactionLinks` com ator de sistema. Se a chave de destino pertence a uma fatura congelada, o lançamento fica onde está (conta em `skipped`).
4. Atualiza `periodStart`, `periodEnd`, `closingDate` e `dueDate` de cada fatura reciclável para o ciclo da sua `statementKey` com os dias atuais (`getStatementCycleByKey`).
5. Recalcula `totalAmount`, `paidAmount` e `status` de todas as faturas do cartão a partir do ledger e reaplica a promoção de status dos lançamentos por data (mesma regra do sync; nunca rebaixa `CLEARED`/`RECONCILED`).
6. Faturas recicláveis que ficaram sem nenhum lançamento são removidas se o repositório permitir sem mudança de schema; senão ficam zeradas (registrar a decisão).
7. Devolve `{ moved, skipped, statementsUpdated, statementsRemoved, statements }`.

Idempotente: rodar duas vezes seguidas devolve `moved = 0` na segunda.

Rota fina: `POST /api/cards/[accountId]/statements/rebuild` (sem corpo) -> 200 `{ moved, skipped, statementsUpdated, statementsRemoved }`; erros pelo mapeamento do módulo de cartões.

Tela `Mais > Contas`, formulário de edição de cartão: quando o dia de fechamento ou de vencimento digitado difere do salvo, aparece a escolha "Aplicar os novos dias" com as opções "Faturas em aberto" (padrão) e "Só as próximas". Ao salvar com "Faturas em aberto", depois do `PATCH` bem-sucedido a tela chama a rota de recálculo e informa o resultado ("Faturas recalculadas: N lançamentos mudaram de fatura."). Falha no recálculo não desfaz a edição: a conta fica salva e a mensagem explica que o recálculo falhou.

## Regras de negócio
- RN-01: fatura com pagamento nunca muda de datas nem perde ou recebe lançamentos pelo recálculo.
- RN-02: lançamento movido pelo usuário (`userLocked.statement`) nunca é reatribuído.
- RN-03: o recálculo não cria, apaga nem altera valor/data de lançamento: só vínculos de fatura, status por data e o cache das faturas. Saldo da conta do cartão não muda.
- RN-04: toda leitura e escrita filtra por `userId`; só o ledger escreve em `transactions`.
- RN-05: dinheiro em centavos; datas ao meio-dia UTC.

## Critérios de aceitação
- [x] CA-01: cartão com fechamento 1 e vencimento 10 e compras sintéticas em dois meses, já sincronizado; após mudar para fechamento 25 e vencimento 5 e rodar o recálculo, cada compra está na fatura do ciclo novo, as faturas têm `closingDate`/`dueDate` dos dias novos e os totais batem com a soma dos lançamentos.
- [x] CA-02: fatura com pagamento registrado fica intacta (datas, itens e totais) e os lançamentos que cairiam nela ficam onde estavam (`skipped`).
- [x] CA-03: lançamento com `userLocked.statement` não muda de fatura.
- [x] CA-04: segunda execução devolve `moved = 0` e não altera nada.
- [x] CA-05: a posição da conta (`getAccountPosition`) é igual antes e depois.
- [x] CA-06: cartão de outro usuário ou inexistente -> `CARD_NOT_FOUND`; rota sem sessão -> 401.
- [x] CA-07: no formulário de cartão, mudar um dos dias mostra a escolha; salvar com "Faturas em aberto" chama `PATCH` e depois a rota de recálculo; com "Só as próximas" chama só o `PATCH` (teste do apoio puro da tela).
- [x] CA-08: `npx vitest run`, `npm run lint`, `npx tsc --noEmit`, `npm run guard:data` e `npx next build` passam.
- [x] CA-09 (QA): fatura nova com `periodStart` ocupado começa no primeiro dia livre; compra, listagem, sync, mover e estornar não falham.
- [x] CA-10 (QA): o sync vincula 1.000 lançamentos em 24 meses em várias transações; falha no meio mantém os lotes feitos; rodar de novo dá `linked = 0`.
- [x] CA-11 (QA): o recálculo pede 120 s ao ledger (padrão de 15 s inalterado) e desfaz tudo se apagar menos faturas que o esperado.
- [x] CA-12 (QA): falha do recálculo aparece como erro; o cartão tem a ação "Recalcular faturas" com confirmação em 2 passos; a mensagem informa os pulados.

## Impacto técnico
### Backend
`src/server/modules/cards/application/rebuild-card-statements.ts` (+ teste), extensão de `CardsRepository` (ex.: `updateStatementCycle`, `deleteStatements`) em `infra/in-memory-cards-repository.ts` e `infra/prisma-cards-repository.ts`, método na fachada `cards-service.ts`, export em `index.ts`, rota `src/app/api/cards/[accountId]/statements/rebuild/route.ts`.
### Frontend
`src/app/(app)/mais/contas/account-sheet.tsx` e `account-ui.ts` (+ teste em `account-ui.test.ts`).
### Banco de dados
Nenhuma mudança de schema.

## Estratégia de testes
- [x] Aplicação (repositório em memória): CA-01 a CA-06.
- [x] Unitário do apoio da tela: CA-07.
- [x] Rota: 401 sem sessão e 200 com o serviço simulado, no padrão de `src/server/modules/cards/http/routes.test.ts`.

## Riscos e rollback
- Reatribuir em massa por engano: mitigado por só agir a pedido, ignorar faturas com pagamento e respeitar `userLocked.statement`. Rodar de novo com os dias corretos refaz.
- Rollback: `git revert`; os vínculos gravados voltam a ser recalculáveis pelo próprio use-case.

## Registro de execução
### Alterações realizadas
- Use-case `rebuildCardStatements`, rota `POST /api/cards/[accountId]/statements/rebuild`, escolha "Aplicar os novos dias" no formulário de cartão e documentação em `docs/domain/cartoes.md`.
- Promoção de status e recálculo do cache extraídos do sync para `statement-maintenance.ts` (mesmo comportamento).
### Arquivos principais
- `src/server/modules/cards/application/{rebuild-card-statements,statement-maintenance}.ts` (+ `rebuild-card-statements.test.ts`)
- `src/server/modules/cards/application/{ports,sync-card-statuses,cards-service,test-helpers}.ts`, `index.ts`
- `src/server/modules/cards/infra/{in-memory,prisma}-cards-repository.ts`, `http/routes.test.ts`
- `src/app/api/cards/[accountId]/statements/rebuild/route.ts`
- `src/app/(app)/mais/contas/{account-sheet.tsx,account-ui.ts,account-ui.test.ts}`
### Decisões
- Troca de vínculo: `setTransactionLinks(..., { actor: 'SYSTEM' })` já sobrescreve a fatura de quem tem uma; só recusa `userLocked.statement`. Ledger sem mudança.
- Faturas vazias não congeladas são apagadas (sem mudança de schema). O `deleteMany` do Prisma filtra `transactions: none`, então o `ON DELETE SET NULL` não dispara.
- `(account_id, period_start)` é único: faturas novas nascem com início provisório (ano 1000, único por chave) e as que mudam de datas passam por ele. Se uma fatura paga já ocupa o início calculado, a aberta começa no dia seguinte.
- Ordem de locks: cria as faturas de destino e depois trava todas por id (a de `ensureAndLockStatements`), antes de escrever no ledger.
- `statementsUpdated` conta as faturas que sobraram e tiveram datas ou cache gravados (inclui criadas); `statementsRemoved` conta só as que já existiam.
- O repositório em memória passou a imitar a unicidade de `periodStart`.
- A chamada `PATCH` + recálculo é a função pura `saveAccountEdit` (chamador injetado), para testar o CA-07.
### Correções dos achados do QA (2026-12-24)
- Início ocupado: `firstFreePeriodStart` (`domain/period-start.ts`) usada por `ensureStatementsInOrder` e pelo recálculo. Mover e estornar chamavam `repo.ensureStatements` direto e passaram a usar a função comum.
- Sync em lotes de 100 (`SYNC_BATCH_SIZE`): criação das faturas, lotes e recálculo final em transações separadas. O sync deixa de ser atômico (idempotente; o cache das faturas fica atrasado se falhar no meio, até a próxima execução).
- `runInTransaction(ctx, fn, { timeoutMs })` no ledger; 120 s só no recálculo.
- Recálculo lança `CONCURRENT_UPDATE` se `deleteStatements` apagar menos que o esperado.
- Tela: `onSaved` leva mensagem e tom; ação "Recalcular faturas" no cartão de conta (só cartão ativo com os dois dias).
- O teste do QA que esperava o sync geral falhar passou a esperar sucesso; os 5 `it.fails` viraram `it`.

### Divergências
- Nenhuma em relação ao comportamento esperado.
### Pendências
- O tempo real com o volume do dono não foi medido (sem banco). Idas ao banco por lançamento, por leitura do código: cerca de 4 para vincular e 7 para promover status (mais nas pernas de pagamento). No recálculo, numa só transação de 120 s, o custo continua linear: com 5.000 lançamentos a mover são cerca de 20.000 idas, o que exige latência abaixo de ~6 ms por ida. Se estourar, tudo é desfeito; abrir a tela Cartões vincula em lotes com os dias novos e o recálculo seguinte fica com pouco a mover.
- O primeiro sync do histórico pode demorar mais que a requisição da tela; o progresso é mantido por lote.
- Reduzir as idas por lançamento exige uma operação em lote no ledger (não feita).
- Estorno com fatura escolhida volta ao ciclo da data no recálculo (não grava `userLocked`).
- Lançamento pulado e sem fatura pode ser ligado à fatura paga pelo próximo sync (comportamento anterior do sync).
- `updateStatementCycle`/`deleteStatements` do Prisma sem teste de integração.
- Nada foi executado contra Postgres; tela não verificada no navegador (os componentes não têm teste).

- (QA, 2ª rodada) `getCardSummary` lê o cache das faturas sem sincronizar: depois de uma falha no meio do sync em lotes o resumo pode mostrar total atrasado até o próximo sync (o detalhe da fatura calcula ao vivo).
- (QA, 2ª rodada) Concorrência no Postgres, só por leitura do código: duas transações criando faturas de chaves diferentes com o mesmo início fazem a perdedora lançar erro genérico (sem repetição automática). Sugestão futura: `CONCURRENT_UPDATE`.
- (QA, 2ª rodada) O recálculo longo segura os locks das faturas; outras operações no mesmo cartão podem estourar os 15 s delas enquanto ele roda.
- (QA, 2ª rodada) Quando o início do período é deslocado, um item pode aparecer com data anterior ao `periodStart` da própria fatura (o vínculo é por `statementKey`, não por intervalo).
- Há testes do QA com "DEFEITO:" no nome que hoje verificam o comportamento corrigido (cosmético).

### Parecer do qa-revisor
- 1ª rodada (2026-12-24): REPROVADO. Bloqueante: colisão de `(conta, periodStart)` ao criar fatura; importantes: falha do recálculo mostrada como sucesso e transação de 15 s. Corrigidos (ver Decisões).
- 2ª rodada (2026-12-24): APROVADO, sem achado bloqueante ou importante; itens menores registrados acima.

## Validação
Em 2026-12-23, no worktree (Windows):

| Comando | Resultado |
| --- | --- |
| `npx vitest run` | 106 arquivos passaram, 11 pulados; 1699 testes passaram, 104 pulados (integração sem `DATABASE_URL_TEST`) |
| `npm run lint` | sem erros |
| `npx tsc --noEmit` | sem erros |
| `npm run guard:data` | 195 testes passaram |
| `npx next build` (`DATABASE_URL` fictício, sem migrate) | compilou; rota `/api/cards/[accountId]/statements/rebuild` listada |
| `npx prettier --check --end-of-line auto` (arquivos alterados) | ok |

Não verificado: SQL do repositório Prisma contra banco real; tela no navegador. O CA-07 é coberto pelo apoio puro; o componente não tem teste.

### Validação final (orquestrador, 2026-12-24, branch integrada com FC2-F1-04, FC2-F1-11 e FC2-F3-06)

| comando | resultado |
| --- | --- |
| `npx vitest run` | 122 arquivos passaram, 11 pulados (integração, sem banco); 1839 testes passaram, 1 falha esperada (`it.fails` em `second-round.qa.test.ts`, pendência registrada na FC2-F1-04), 104 pulados |
| `npm run lint` | sem erros |
| `npx tsc --noEmit` | sem erros |
| `npm run guard:data` | 195 testes passaram |
| `npx next build` (`DATABASE_URL` fictício) | concluído |

Não verificado: nada rodou contra Postgres nem em navegador.

## Handoff
Link para o handoff ativo, quando aplicável.
