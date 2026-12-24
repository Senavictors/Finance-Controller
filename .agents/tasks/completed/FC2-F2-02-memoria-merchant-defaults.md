---
id: FC2-F2-02
title: Memória de merchant e defaults de captura
status: completed
type: feature
phase: F2
wave: 2
owner: dominio-financeiro
depends_on: [FC2-F2-01]
created_at: 2026-10-05
updated_at: 2026-12-23
affected_modules: [merchants, capture]
related_use_cases: []
related_adrs: [ADR-024, ADR-025, ADR-002]
---

# FC2-F2-02 — Memória de merchant e defaults de captura

## Contexto
O parser (FC2-F2-01) devolve só texto: `description: "ifood"`, valor, conta. Para lançar em menos de 5 segundos o usuário não pode escolher categoria nem conta toda vez. A categorização é em camadas com override do usuário (ADR-024): camada 1 é a escolha explícita do usuário (sempre vence), camada 2 é a memória do merchant (esta task), camada 3 são regras aprendidas/usuário (FC2-F4-03) e camada 4 é LLM few-shot (FC2-F5-03). Esta task entrega as camadas 1 e 2 e os defaults de conta, para o Draft já chegar à sheet com categoria sugerida, conta provável e top-2 alternativas.

## Problema
No 1.x a categoria é um campo obrigatório escolhido a cada lançamento (`src/components/category-picker.tsx` e `src/app/(app)/transactions/transaction-form.tsx`), e a conta default é a primeira em ordem alfabética, o que gera erro de conta (spec §1, "Lançar é caro"). Não existe entidade de merchant; a descrição é texto solto e nada aprende com o uso.

## Objetivo
1. Normalizar descrições em uma chave de merchant estável (`ifood`, `uber`, `amazon`).
2. Aprender com cada lançamento confirmado: atualizar `Merchant` (categoria padrão, últimas 3 categorias, conta mais usada).
3. Enriquecer um Draft com `categoryId` sugerida, `categorySource`, `confidence`, top-2 alternativas explicadas e conta default, respeitando a hierarquia de camadas.
4. Fornecer "sugestões recentes" (descrições mais usadas/recentes) para a sheet.

## Fora de escopo
- Motor de regras e normalização de descrição bruta de extratos (`FC2-F4-03`).
- LLM (`FC2-F5-03`).
- UI (a sheet consome via `FC2-F2-04`).
- Natureza Must/Need/Want por merchant além de guardar o campo (a edição fica em "Mais").

## Comportamento atual
Não há `Merchant` no 1.x. Há `Category` com `type` INCOME/EXPENSE e `Transaction.description` (`prisma/schema.prisma`, 1.x). O picker `src/components/category-picker.tsx` é reaproveitável como referência de UI para a F2-04, não como lógica.

## Comportamento esperado
Contrato (arquivo `src/server/modules/merchants/domain/types.ts`):
```ts
export type MerchantMemory = {
  id: string
  key: string                        // chave normalizada
  aliases: string[]
  defaultCategoryId: string | null   // definida/travada pelo usuário ou promovida pelo aprendizado
  defaultCategoryLocked: boolean     // true quando o usuário escolheu "sempre usar esta categoria"
  lastCategoryIds: string[]          // até 3, mais recente primeiro
  lastAccountIds: { accountId: string; count: number; lastUsedAt: string }[]
  nature: 'MUST' | 'NEED' | 'WANT' | null
}

export type CategorySuggestion = {
  categoryId: string
  source: 'USER_LOCK' | 'MERCHANT_DEFAULT' | 'MERCHANT_RECENT'
  confidence: number                 // 0..1
  reason: string                     // texto curto para a UI: "Você usou 'Delivery' nas últimas 3 vezes"
}

export type EnrichedDraft = Draft & {
  merchantKey: string | null
  categoryId: string | null
  categorySource: CategorySuggestion['source'] | null
  alternatives: CategorySuggestion[]     // no máximo 2, sem repetir categoryId
  accountSuggestion: { id: string; reason: string } | null
}
```
Função pura principal: `enrichDraft(draft: Draft, memory: MerchantMemory | null, recentAccountId: string | null): EnrichedDraft`. Use-case de aprendizado: `learnFromTransaction(tx)` em `application/`. Consulta: `listRecentMerchants(userId, limit)`.

Hierarquia (RN abaixo): escolha explícita na sheet (`userLocked.categoryId` no Transaction, já gravado pela F2-03) > `Merchant.defaultCategoryLocked` > `defaultCategoryId` promovido > categoria mais recente se as últimas 3 coincidem > nada (a F4-03/F5-03 podem preencher depois).

## Regras de negócio
- RN-01 (chave): `normalizeMerchantKey(raw)` aplica minúsculas, remove acentos, remove prefixos de meio de pagamento (`pix`, `compra`, `pgto`, `debito`, `credito`, `pag`, `*`), remove dígitos finais de filial/loja e pontuação, descarta stopwords (`de`, `da`, `do`, `dos`, `das`, `e`), colapsa espaços e usa até as 2 primeiras palavras significativas. `"iFood *Restaurante 12"` e `"IFOOD"` geram `ifood`. `"Uber Trip"` gera `uber`. `"Mercado Livre"` mantém `mercado livre` (2 palavras).
- RN-02 (aliases): variações vistas viram `aliases` do mesmo `Merchant` quando a chave difere mas o usuário confirma a mesma categoria 2 vezes; não há fusão automática de chaves diferentes sem essa confirmação.
- RN-03 (promoção): quando as últimas 3 categorias confirmadas do merchant são iguais, `defaultCategoryId` passa a essa categoria. Duas categorias diferentes nas últimas 3 não promovem e o merchant fica sem default, mas as duas entram em `alternatives`.
- RN-04 (override do usuário): se o usuário troca a categoria de uma sugestão na sheet ou na lista, o `learnFromTransaction` registra a nova categoria em `lastCategoryIds`; se ele marca "sempre usar esta categoria", `defaultCategoryLocked = true` e nenhuma promoção automática a altera depois. Desfazer o travamento é uma ação explícita.
- RN-05 (confiança): `USER_LOCK` = 1.00; `MERCHANT_DEFAULT` promovido = 0.90; `MERCHANT_RECENT` (só o último uso) = 0.55. O texto `reason` cita a contagem real ("nas últimas 3 vezes").
- RN-06 (conta): conta sugerida só quando o Draft não traz conta no texto (`account == null`): usa a conta mais frequente do merchant nos últimos 90 dias; empate vai para a mais recente; se o merchant é desconhecido usa `recentAccountId` (última conta usada em qualquer lançamento). Nunca ordenar contas alfabeticamente.
- RN-07 (tipo): a categoria sugerida deve ter `type` compatível com o `kind` do Draft (EXPENSE usa categoria de despesa; INCOME usa de entrada). Categoria incompatível é descartada. TRANSFER não recebe categoria.
- RN-08 (privacidade): `Merchant` guarda só texto de descrição e ids; nenhum dado de conta bancária ou nome de terceiro identificável é copiado para exemplos de teste.
- RN-09 (idempotência): `learnFromTransaction` pode ser chamado duas vezes para a mesma transação sem duplicar contagem (chave `transactionId` em `lastAccountIds` não é guardada; usar `Transaction.merchantId` já preenchido como sinal de "já aprendida").
- RN-10 (recentes): `listRecentMerchants` retorna até 8 merchants distintos dos últimos 60 dias, ordenados por frequência e depois por recência, cada um com categoria default, conta provável e último valor, para os "chips de sugestão" da sheet.

## Critérios de aceitação
- [x] CA-01: `normalizeMerchantKey` resolve os exemplos de RN-01 (tabela de 15 casos, abaixo).
- [x] CA-02: após 3 confirmações do mesmo merchant com a mesma categoria, `enrichDraft` devolve `categorySource = 'MERCHANT_DEFAULT'`, confiança 0.90 e `reason` citando 3 vezes.
- [x] CA-03: com 2 categorias diferentes nas últimas 3 confirmações, não há default; `alternatives` traz as duas (máximo 2) e `categoryId` fica nulo.
- [ ] CA-04: `defaultCategoryLocked = true` não é alterada por 3 confirmações de outra categoria; só `lastCategoryIds` muda. (fora de escopo: exige coluna nova)
- [x] CA-05: conta sugerida respeita RN-06 (mais frequente em 90 dias, empate pela mais recente, fallback para `recentAccountId`).
- [x] CA-06: categoria de tipo incompatível nunca é sugerida (RN-07).
- [x] CA-07: toda consulta e escrita do módulo filtra por `userId`.
- [x] CA-08: `learnFromTransaction` chamado duas vezes para a mesma transação não altera contagens na segunda chamada. (atendido por `refreshMerchantMemory` idempotente; ver Divergências)
- [x] CA-09: `npm run lint`, `npm test`, `npx next build` passam.

## Impacto técnico
### Backend
- `src/server/modules/merchants/domain/normalize-merchant.ts` (+ teste), `suggest-defaults.ts` (`enrichDraft`, puro, + teste), `types.ts`.
- `src/server/modules/merchants/application/learn-from-transaction.ts`, `list-recent-merchants.ts`, `lock-merchant-category.ts` (use-cases; a mesma função serve UI, bot e MCP, ADR-025).
- `src/server/modules/merchants/infra/merchant-repository.ts` (Prisma; `findByKey(userId, key)`, `upsert`, `recentByUser`).
- `src/server/modules/merchants/http/schemas.ts` (Zod para lock/unlock).
- Rota fina `src/app/api/merchants/recent/route.ts` (GET) e `src/app/api/merchants/[id]/category-lock/route.ts` (PUT, DELETE).
- Integração com a F2-03: `createFromDraft` chama `learnFromTransaction` após persistir (via gancho `afterCreate`, ver FC2-F2-03).
### Frontend
Nenhum (consumo na FC2-F2-04).
### Banco de dados
Usa o modelo `Merchant` criado na FC2-F0-02 (aliases, categoria padrão, últimas 3 categorias, natureza). Campos `defaultCategoryLocked` e `lastAccountIds Json` podem não existir no schema da F0-02: conferir `prisma/schema.prisma`; se faltarem, criar migration `add_merchant_memory_fields` (somente colunas aditivas e nulas) e registrar em "Divergências". Índice recomendado: `@@unique([userId, key])`.
### Integrações
Nenhuma externa.
### Segurança
Todas as rotas exigem sessão (`requireAuth`, padrão do 1.x em `src/server/auth`) e filtram por `userId`. Validar `categoryId` pertence ao usuário antes do lock.

## Plano de implementação
- [x] Etapa 1: `types.ts` e `normalize-merchant.ts` com a tabela de testes.
- [x] Etapa 2: `suggest-defaults.ts` (`enrichDraft`) com RN-03, RN-05 a RN-07; função pura.
- [x] Etapa 3: `merchant-repository.ts` e verificação do schema (migration aditiva se preciso).
- [x] Etapa 4: `learn-from-transaction.ts` (RN-02 a RN-04, RN-09), transação Prisma única.
- [x] Etapa 5: `list-recent-merchants.ts` (RN-10) e `lock-merchant-category.ts`.
- [x] Etapa 6: rotas finas e schemas Zod.
- [x] Etapa 7: expor `enrichDraft` no `index.ts` do módulo e documentar o gancho para a F2-03.
- [ ] Etapa 8: atualizar `docs/domain/` e `.agents/context/CONTEXT.md`.

## Estratégia de testes
- [x] Unitários, `normalizeMerchantKey` (entrada, chave esperada): `iFood *Restaurante 12` e `ifood`; `IFOOD` e `ifood`; `Uber Trip` e `uber`; `UBER *TRIP 8821` e `uber`; `Pix Padaria Central` e `padaria central`; `compra amazon.com.br` e `amazon`; `Mercado Livre*Pedido` e `mercado livre`; `açaí da vila` e `acai vila`; `   ` e `` (vazio, merchant nulo); `99` e `99`; `Netflix.com` e `netflix`; `PAG*Farmacia 03` e `farmacia`; `Posto 24h` e `posto`; `Spotify` e `spotify`; `iFood iFood` e `ifood`.
- [x] Unitários, `enrichDraft`: promoção com 3 iguais; 2 diferentes sem default; lock vence; categoria incompatível descartada; merchant nulo mantém `categoryId` nulo e mantém conta do texto; conta do texto nunca é substituída pela sugerida; `alternatives` nunca repete a categoria principal; no máximo 2.
- [x] Unitários, conta: frequências 5 x 3 vence 5; empate 3 x 3 vence a mais recente; fora da janela de 90 dias é ignorada.
- [x] Integração (Prisma, banco de teste ou mocks do repositório conforme padrão da FC2-F0-07): `learnFromTransaction` x2 idempotente; isolamento por `userId` (merchant de outro usuário nunca é lido).
- [ ] E2E: não aplicável.
- [ ] Manual: lançar 3x `uber 18 nubank` na F2-04 e verificar que a quarta já vem com categoria e explicação.

Edge cases: merchant com categoria apagada pelo usuário (default vira nulo, sem erro); transferência não aprende categoria; estorno (`isRefund`) não conta como confirmação de categoria de despesa; descrição vazia não cria Merchant.

## Riscos e rollback
- Risco: promoção errada por 3 lançamentos iguais mas coincidentes (ex.: `mercado` usado em duas naturezas). Mitigação: sempre mostrar `reason` e permitir lock/unlock; override do usuário vence.
- Risco: chave curta demais colidir (`99`). Mitigação: chave nunca vazia; aliases só por confirmação.
- Rollback: tabelas/colunas aditivas; desabilitar o gancho `afterCreate` de aprendizado reverte o comportamento sem tocar dados.

## Registro de execução
### Alterações realizadas
- Módulo `merchants` novo (domínio puro, use-cases com porta, repositório Prisma e em memória, casca HTTP, `index.ts` e `service.ts`).
- `GET /api/merchants/memory`.
- Documentação em `docs/domain/merchants.md` e `docs/api/merchants.md`.

### Arquivos principais
- `src/server/modules/merchants/` (`domain/`, `application/`, `infra/`, `http/`, `index.ts`, `service.ts`)
- `src/app/api/merchants/memory/route.ts`, `src/app/api/merchants/routes.test.ts`

### Decisões
- Memória é cache recalculado do ledger (`computeMemory` + `refreshMerchantMemory`): idempotente, sem "desfazer aprendizado".
- Parcelas de uma compra contam como um uso só, na data da compra (senão uma compra em 3x promoveria categoria); nos recentes o valor é o total da compra.
- `PLANNED` e data futura não ensinam; conta arquivada ensina categoria, mas não é sugerida.
- `merchantName` e `REFUND_TAG` reaproveitados de `reports`.

### Divergências
O contrato da delegação vale sobre o texto original da task.
- Sem `defaultCategoryLocked`, `lastAccountIds`, `aliases` no tipo nem fonte `USER_LOCK`: o schema não tem as colunas e não houve migration. CA-04 não se aplica.
- `MerchantMemory` usa `recentCategoryIds`, `accountUsage` e `name`; `EnrichedDraft` ganhou `categoryReason`; assinatura `enrichDraft(draft, { memory, recentAccountId, categories, today })`.
- `learnFromTransaction`, `listRecentMerchants` e `lock-merchant-category` substituídos por `resolveMerchant`, `refreshMerchantMemory` e `listMerchantMemory`. RN-09 é atendida pelo recálculo.
- Rotas: só `GET /api/merchants/memory` (sem `recent` separada, sem `category-lock`, sem schemas Zod porque não há entrada).
- Gancho `afterCreate` não implementado aqui: a F2-03 chama o serviço (ver `docs/domain/merchants.md`).
- Os 15 casos da tabela (mais `iFood iFood`) bateram com o reuso de `merchantName`; nenhuma linha divergiu.
- "Não sugerir conta" vale para qualquer `draft.account` preenchido, inclusive `source: 'DEFAULT'`.
- Índice real é `@@unique([userId, normalizedKey])`.
- `.agents/context/CONTEXT.md` não atualizado (fora do permitido nesta delegação).

### Pendências
- Trava "sempre usar esta categoria" (coluna `defaultCategoryLocked` e rotas): precisa de migration.
- Aliases por confirmação (RN-02).
- Backfill de `merchantId` nos lançamentos importados do histórico; a memória aprende só pelos lançamentos novos.
- Integração com a F2-03 (`resolveMerchant` e `refreshMerchantMemory` na criação, edição e exclusão). As rotas atuais de edição e exclusão ainda não recalculam.
- Quem usa o parser não deve passar `defaultAccountId` se quiser a sugestão de conta por merchant.
- Repositório Prisma não exercitado contra banco real (sem `.env`); coberto por tipos e por teste com cliente falso.
- Teste manual na sheet (F2-04).

## Validação
Rodado no worktree, sem `.env` nem banco.

| Comando | Resultado |
| --- | --- |
| `npx vitest run` | 119 arquivos passaram, 11 pulados; 2046 testes passaram, 104 pulados |
| `npx vitest run --coverage --coverage.include="src/server/modules/merchants/domain/**" src/server/modules/merchants` | 70 testes; statements 99,29%, branches 99,09%, funções 100%, linhas 100% |
| `npx tsc --noEmit` | sem erros |
| `npm run lint` | sem erros |
| `npm run guard:data` | 4 arquivos, 195 testes passaram |
| `npx next build` (com `DATABASE_URL` fictício, sem migrate) | concluído; `ƒ /api/merchants/memory` na lista de rotas |

`format:check` não foi usado como critério (falha local por CRLF); `prettier --write` aplicado nos arquivos alterados.


## Revisão QA
Data: 2026-12-24. Commit revisado: `9c6a71f`. Parecer: **APROVADO** (nenhum bloqueante).

Critérios: CA-01, 02, 03, 05, 06, 07, 08 (via recálculo idempotente) e 09 atendidos, com testes em `src/server/modules/merchants/`. CA-04 não atendido, justificado: exige coluna nova, fora do escopo decidido pelo orquestrador. Teste manual da sheet depende da F2-04.

| Comando | Resultado |
| --- | --- |
| `npx vitest run` (antes do ajuste de QA) | 2045 passaram, 104 pulados, 1 falha por timeout de 30 s em `no-literal-colors`; isolado: 108/108 |
| cobertura do domínio | 70 testes; 99,29% statements, 99,09% branches, 100% funções e linhas |
| `npx tsc --noEmit`, `npm run lint`, `npm run guard:data` (195), `npx next build` | passaram |
| `npx vitest run src/server/modules/merchants src/app/api/merchants` (após o ajuste) | 92/92 |

Ajuste de QA: "compra no débito"/"compra no crédito" sem nome gerava a chave `no debito`/`no credito`; agora é vazia (`normalize-merchant.ts`, `LEADING_PAYMENT`). Testes novos em `domain/qa-review.test.ts`.

Achados não bloqueantes:
- "Compra com cartão - Loja" e "Compra cartão - Loja" viram `com cartao`/`cartao` (o nome se perde e lojas colidem). Formato não coberto por `merchantName`.
- A marca `/\buber/` de `reports` faz "Uberlandia Supermercado" virar `uber`; "UBER *EATS" vira `uber`, não `uber eats`.
- Só 2 palavras: "mercado sao jose" e "mercado sao joao" colidem (RN-01, por desenho).
- Com categoria apagada ou de outro tipo entre as 3 recentes, o `reason` diz "nas últimas 2 vezes" sem serem as últimas; entrada e despesa dividem as 3 vagas.
- A conta sugerida ignora o tipo (compra parcelada pode receber conta que não é cartão): tratar na F2-03/04.
- Recategorizar uma única parcela pode não ser aprendido (vale a parcela efetivada mais recente).
- Cada recálculo sobrescreve `defaultCategoryId`: a futura trava precisa de guarda.
- Riscos só visíveis com banco real: consultas do repositório Prisma (`createMany` com `skipDuplicates`, `groupBy` por `_max.date`, `select` aninhado) conferidas por tipos, não executadas.

## Handoff
Link para o handoff ativo, quando aplicável.

### Integração (orquestrador, 2026-12-24)
- Parecer do QA: APROVADO (seção "Revisão QA"). Commit do QA incorporado.
- `src/server/modules/capture/infra/merchants-adapter.ts` liga a captura a `getMerchantsService()` (commit da FC2-F2-03).
- `PATCH`/`DELETE /api/transactions/[id]` passam a recalcular a memória do estabelecimento (3 testes de rota em `src/server/modules/ledger/http/routes.test.ts`).
- Pendências herdadas do QA, não tratadas aqui: marca `uber` casando com `Uberlandia` (em `reports/domain/merchant.ts`, fora do escopo); chave limitada a 2 palavras pode misturar lojas de nome parecido; vagas de categoria divididas entre entrada e despesa; repositório Prisma sem execução contra banco real.
