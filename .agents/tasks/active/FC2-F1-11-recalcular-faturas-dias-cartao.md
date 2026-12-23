---
id: FC2-F1-11
title: Recalcular faturas quando os dias do cartão mudam
status: active
type: feature
phase: F1
wave: 4
owner: dominio-financeiro
depends_on: [FC2-F1-03, FC2-F1-02]
created_at: 2026-12-23
updated_at: 2026-12-23
affected_modules: [cards, accounts, app-mais]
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
- [ ] CA-01: cartão com fechamento 1 e vencimento 10 e compras sintéticas em dois meses, já sincronizado; após mudar para fechamento 25 e vencimento 5 e rodar o recálculo, cada compra está na fatura do ciclo novo, as faturas têm `closingDate`/`dueDate` dos dias novos e os totais batem com a soma dos lançamentos.
- [ ] CA-02: fatura com pagamento registrado fica intacta (datas, itens e totais) e os lançamentos que cairiam nela ficam onde estavam (`skipped`).
- [ ] CA-03: lançamento com `userLocked.statement` não muda de fatura.
- [ ] CA-04: segunda execução devolve `moved = 0` e não altera nada.
- [ ] CA-05: a posição da conta (`getAccountPosition`) é igual antes e depois.
- [ ] CA-06: cartão de outro usuário ou inexistente -> `CARD_NOT_FOUND`; rota sem sessão -> 401.
- [ ] CA-07: no formulário de cartão, mudar um dos dias mostra a escolha; salvar com "Faturas em aberto" chama `PATCH` e depois a rota de recálculo; com "Só as próximas" chama só o `PATCH` (teste do apoio puro da tela).
- [ ] CA-08: `npx vitest run`, `npm run lint`, `npx tsc --noEmit`, `npm run guard:data` e `npx next build` passam.

## Impacto técnico
### Backend
`src/server/modules/cards/application/rebuild-card-statements.ts` (+ teste), extensão de `CardsRepository` (ex.: `updateStatementCycle`, `deleteStatements`) em `infra/in-memory-cards-repository.ts` e `infra/prisma-cards-repository.ts`, método na fachada `cards-service.ts`, export em `index.ts`, rota `src/app/api/cards/[accountId]/statements/rebuild/route.ts`.
### Frontend
`src/app/(app)/mais/contas/account-sheet.tsx` e `account-ui.ts` (+ teste em `account-ui.test.ts`).
### Banco de dados
Nenhuma mudança de schema.

## Estratégia de testes
- [ ] Aplicação (repositório em memória): CA-01 a CA-06.
- [ ] Unitário do apoio da tela: CA-07.
- [ ] Rota: 401 sem sessão e 200 com o serviço simulado, no padrão de `src/server/modules/cards/http/routes.test.ts`.

## Riscos e rollback
- Reatribuir em massa por engano: mitigado por só agir a pedido, ignorar faturas com pagamento e respeitar `userLocked.statement`. Rodar de novo com os dias corretos refaz.
- Rollback: `git revert`; os vínculos gravados voltam a ser recalculáveis pelo próprio use-case.

## Registro de execução
### Alterações realizadas
### Arquivos principais
### Decisões
### Divergências
### Pendências

## Validação
Comandos e resultados.

## Handoff
Link para o handoff ativo, quando aplicável.
