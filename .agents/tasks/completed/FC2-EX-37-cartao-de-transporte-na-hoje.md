---
id: FC2-EX-37
title: Cartão de transporte na Hoje, com marcação trabalho/pessoal
status: completed
type: feature
owner: orquestrador
depends_on: []
created_at: 2026-12-31
updated_at: 2026-12-31
affected_modules: [transport, budget, ledger, tools, app-hoje]
related_use_cases: []
related_adrs: [ADR-022, ADR-025, ADR-029]
---

# FC2-EX-37 — Cartão de transporte na Hoje, com marcação trabalho/pessoal

## Origem
Pedido do dono em 2026-12-31. O texto abaixo é a especificação dele, na íntegra (dados fictícios). Regras (RN), casos de borda e critérios de aceite (CA) valem como estão escritos.

---

## Especificação: cartão de transporte na tela Hoje, com marcação trabalho/pessoal

Você está no repositório Finance Controller 2.0. Leia primeiro `CLAUDE.md`, `AGENTS.md`, `.agents/context/CONTEXT.md` e a Constituição em `.agents/test-onboarding.md`. Siga o fluxo da casa: orquestrador, papéis de `.claude/agents/`, um arquivo de task e parecer do `qa-revisor`.

Este texto foi escrito a partir do commit `ed18709` (28/12/2026). Antes de começar, rode `git status` e `git log -5 --oneline`. Se houver trabalho local não enviado ou commits mais novos nos arquivos citados aqui, adapte ao código atual e me diga o que mudou. Se algo aqui contradisser o código ou um ADR, pare e pergunte.

### 1. Objetivo

Abrir o app no iPhone e ver, sem tocar em nada:

1. quanto já gastei com transporte no ciclo e quanto sobra do teto;
2. quanto posso gastar por dia presencial até o fim do ciclo;
3. quanto cada dia presencial tem custado de verdade.

Para o item 3, o app precisa saber o que foi trabalho e o que foi pessoal. O extrato só traz o nome do aplicativo de corrida, então eu marco com um toque, numa lista curta que já vem com sugestão.

### Fora de escopo

- Marcar ida ou volta, e mostrar "quantas corridas cabem". O ledger guarda só o dia, sem hora, e o preço por corrida varia demais. A conta é por dia presencial.
- Simular ou salvar cenários de trajeto.
- Editar presença ou regra de renda pela tela (é a próxima entrega).
- Marcar sozinho, sem o meu toque, e criar regra automática por dia ou hora.
- Mudar orçamento, Flex, Disponível, saldos, faturas, renda ou categorias.
- Pluggy ou Open Finance dentro do sistema. Migration e dependência nova.

### 2. O que já existe e deve ser reaproveitado

| Peça | Onde |
| --- | --- |
| `Transaction.tags` (texto livre, índice GIN) | `prisma/schema.prisma` |
| `#tag` na captura rápida | `src/server/modules/capture/domain/parse-quick-add.ts`, `tags.ts` |
| Tags editáveis até em lançamento conferido | `RECONCILED_MUTABLE_FIELDS` em `src/server/modules/ledger/domain/rules.ts` |
| Dias presenciais (dias da semana, feriados, folgas, ajustes) | `presentialDays` em `src/server/modules/income/domain/calendar.ts` |
| Ciclo e linhas do orçamento, com herança | `getBudgetCycle` em `src/server/modules/budget/application/get-budget-cycle.ts` |
| Gasto do ciclo com estornos abatidos | `listCycleTransactions` (porta `BudgetRepository`) e `toFlexTxs` em `budget/domain/ledger-rows.ts` |
| Balde de cada categoria | `categoryBuckets` em `budget/domain/buckets.ts` |
| Situação contra o teto (80% e 100%) | `limitStatus` em `budget/domain/flex.ts` |
| Escrita atômica no ledger | `runInTransaction` do serviço de `ledger` |
| Padrão de ação de tela com erro tratado | `src/app/(app)/lancamentos/inbox/actions.ts` |
| Padrão de tools por domínio | `tools/domains/recorrencias.ts` e `recorrencias-deps.ts` |

### 3. Regras de negócio

**RN-01. Finalidade.** Duas tags com significado: `trabalho` e `pessoal`. `lazer` é lida como `pessoal`. Compare sem diferenciar maiúsculas e sem espaços nas pontas. Sem nenhuma delas, ou com as duas finalidades ao mesmo tempo, o gasto está "a marcar". Marcar grava só a tag escolhida e remove as outras de finalidade; as demais tags (`credito`, `debito`, `pix`, `estorno` etc.) ficam. Marcar com `null` limpa a finalidade.

**RN-02. O que é transporte.** Categoria de chave `transporte` e todas as descendentes, inclusive arquivadas. Vale para corrida, recarga de bilhete, combustível, estacionamento e pedágio. Não filtre por nome de aplicativo nem só pela subcategoria "Aplicativo e táxi": há corridas gravadas direto na categoria mãe. Subcategoria com linha própria em outro balde (por exemplo, IPVA em `NON_MONTHLY`) fica de fora, pela mesma regra de `categoryBuckets`.

**RN-03. Teto.** É a linha do orçamento do ciclo na categoria `transporte`, usando `cyclePlannedCents`. Não crie campo nem configuração nova. Sem essa linha, ou com valor zero, `limitCents` é `null`. Linha que exista só numa subcategoria não vira o teto.

**RN-04. Gasto.** Use as mesmas linhas e a mesma conversão do Flex (`listCycleTransactions` e `toFlexTxs`): só `EXPENSE`, sem previsto, sem fora do orçamento, dentro do ciclo, com devoluções abatidas. Quando a linha de `transporte` é `FLEX`, o total tem de ser igual, ao centavo, ao gasto que `getFlex().watch` mostra para ela.

**RN-05. Estorno.** A parte ligada de uma devolução herda a finalidade do gasto original, mesmo que ele seja de outro ciclo; a sobra usa as tags da própria devolução. Gasto devolvido por inteiro some da lista de marcação. Estorno sem vínculo aparece na lista e pode ser marcado, para os totais fecharem.

**RN-06. Dias presenciais.** Vêm das regras de renda ativas com `perDayCents > 0` cuja vigência cruza o ciclo. Chame `presentialDays` com início e fim do ciclo, `weekdays`, `extraDaysOff` e `attendanceOverrides`. A vigência decide só se a regra entra, e não corta dias (ADR-029: ela limita pagamentos). Com mais de uma regra, una as datas sem repetir. Sem regra, `days` é `null` e o cartão mostra só gasto e teto.

**RN-07. Por dia presencial.**

- Se hoje é presencial: `base = teto - gasto até ontem`, e hoje conta entre os dias que faltam. Assim o número não encolhe durante o dia; o gasto de hoje aparece à parte.
- Se hoje não é: `base = teto - gasto total`, contando a partir de amanhã.
- "Gasto até ontem" é o total do ciclo menos o que tem a data de hoje.
- `allowancePerDayCents = floor(max(0, base) / dias que faltam)`; `null` sem teto, sem regra ou sem dias.
- A conta supõe que o resto do teto vai só para o trabalho. Diga isso no sheet.

**RN-08. Custo real.** `averageWorkPerDayCents = floor(gasto de trabalho com data antes de hoje / dias presenciais antes de hoje)`; `null` sem dias ou sem gasto de trabalho positivo. `daysThatFit = min(dias que faltam, floor(max(0, base) / média))`. Se houver gasto a marcar antes de hoje, devolva `isPartial: true` e a tela diz "parcial".

**RN-09. Sugestão.** Data presencial sugere `trabalho`; as outras, `pessoal`. Sem regra de renda não há sugestão. É só sugestão: nada é gravado, nem entra na média, sem confirmação minha.

**RN-10. Dinheiro e datas.** Centavos inteiros; datas `YYYY-MM-DD`; hoje vem de `calendarDayInZone` e é sempre parâmetro. Nenhuma soma na tela nem na tool.

### Exemplo de referência (dados fictícios; use como teste)

Ciclo de 05/10/2026 a 04/11/2026, hoje 20/10/2026, regra de segunda a sexta. Feriados: 12/10 e 02/11.

| Entrada ou resultado | Valor |
| --- | --- |
| Teto | 60000 |
| Antes de hoje: trabalho / pessoal / a marcar | 25000 / 6000 / 2000 |
| Hoje: trabalho | 2500 |
| Dias presenciais: total / antes de hoje / que faltam, com hoje | 21 / 10 / 11 |
| `spentCents` / `remainingCents` | 35500 / 24500 |
| `allowancePerDayCents` | 2454 |
| `averageWorkPerDayCents` / `isPartial` | 2500 / `true` |
| `daysThatFit` | 10 |

### 4. Backend

Módulo novo `src/server/modules/transport/`, em camadas:

- `domain/purpose.ts`: `purposeOf(tags)` e `withPurpose(tags, purpose)`.
- `domain/overview.ts`: função pura com RN-02 a RN-09.
- `application/get-transport-overview.ts` e `application/mark-purpose.ts`, com portas próprias.
- `infra/default-deps.ts`: liga as portas ao orçamento, às categorias (que têm `key`), à renda e ao ledger.
- `index.ts`: API pública, sem importar `@/server/db`.

```ts
type Purpose = 'WORK' | 'PERSONAL'

interface TransportOverview {
  today: string
  cycle: { start: string; end: string; dayIndex: number; daysInCycle: number }
  limitCents: number | null
  status: 'OK' | 'WARN' | 'OVER' | null
  spentCents: number
  spentTodayCents: number
  remainingCents: number | null // pode ser negativo
  byPurpose: { workCents: number; personalCents: number; unmarkedCents: number }
  days: { total: number; elapsed: number; remaining: number; isTodayPresential: boolean } | null
  allowancePerDayCents: number | null
  averageWorkPerDayCents: number | null
  daysThatFit: number | null
  isPartial: boolean
  pendingCount: number
  items: Array<{
    id: string
    date: string
    description: string
    netCents: number // já com as devoluções ligadas; negativo em estorno sem vínculo
    purpose: Purpose | null
    suggested: Purpose | null
  }>
}

getTransportOverview(userId, { today }, deps): Promise<TransportOverview>
markTransportPurpose(userId, { items: Array<{ id: string; purpose: Purpose | null }> }, deps):
  Promise<{ changed: Array<{ id: string; previous: Purpose | null }> }>
```

Pontos de atenção:

- `BudgetLedgerRow` ainda não traz as tags do gasto original. Acrescente campos opcionais em `refundOf` (`id`, `tags`) e em `allocations[].expense` (`tags`), no `select` do Prisma e no repositório em memória. Não mude o contrato nem o resultado de `toFlexTx`, `toFlexTxs` e `computeFlex`.
- `netCents` abate as devoluções ligadas que estão nas linhas do ciclo.
- `markTransportPurpose` recebe de 1 a 100 itens, sem id repetido, e roda numa única `runInTransaction`, em ordem de id: lê cada lançamento, confere que é meu e de transporte, monta a lista com `withPurpose` e chama `uow.updateTransaction(id, { tags })` com o ator padrão `USER`. Um id inválido derruba o lote inteiro. Item que já está na finalidade pedida não é regravado. Se o gasto estava com as duas finalidades, `previous` é `null`.
- A escrita não pode mexer em saldo, fatura, categoria nem situação.
- Só o módulo `ledger` escreve em `transactions` (`tests/guards/ledger-boundaries.ts`).

### 5. Tela, pensada primeiro para o iPhone

### Cartão na Hoje

Logo abaixo do hero, antes de "Vence em breve": é o segundo bloco no celular. Passe por um slot do `AvailablePanel`. Se a engine Disponível falhar, o cartão continua aparecendo; se o transporte falhar, só ele some e o log leva só o nome do erro, como em `loadRitual`. Ele aparece também no retorno de "Nenhum lançamento ainda" quando houver teto.

```text
TRANSPORTE ATÉ 04/11
R$ 24,54 por dia presencial
Faltam 11 dias · hoje já foram R$ 25,00
[===========|------]            <- marcador do dia do ciclo
R$ 355,00 de R$ 600,00
Trabalho 275,00 · Pessoal 60,00 · A marcar 20,00
Média de R$ 25,00 por dia de trabalho (parcial). Cabem 10 dos 11 dias.
[ Marcar 1 gasto ]
```

Estados, nesta ordem:

1. Sem teto: gasto do ciclo, divisão e link "Definir teto" para `/planejar`. Sem gasto e sem teto, o cartão não aparece.
2. Acima do teto: "Passou R$ X do teto" em destaque e "Ainda faltam N dias presenciais". Sem valor por dia.
3. Sem regra de renda: "Restam R$ X do teto", sem nada por dia.
4. Sem dia presencial até o fim do ciclo: "Restam R$ X" e "Nenhum dia presencial até dd/mm".
5. Normal: o desenho acima. Se o valor por dia for zero, diga "O teto acabou".

Sem gasto a marcar, o botão vira "Ver gastos". Sem média, a linha dela some.

### Sheet "Gastos de transporte"

- `Sheet` com `snap="tall"`. No topo, com itens pendentes e sugestão: botão "Aceitar N sugestões".
- `Segmented` "A marcar" e "Todos". Agrupe por dia, do mais recente ao mais antigo. O título do dia diz a data, "dia presencial" quando for, e a sugestão em texto.
- Cada item: descrição, valor líquido e dois `Chip`, "Trabalho" e "Pessoal", com `aria-pressed`. Um toque salva. Tocar no selecionado limpa. Uma sugestão nunca aparece como já selecionada.
- Resposta imediata na tela; em erro, volta ao estado anterior e avisa. Toast com "Desfazer" para o toque único e para o lote, usando `previous`. Não permita dois envios do mesmo item ao mesmo tempo.
- Depois de salvar, revalide `/hoje` sem fechar o sheet nem perder a rolagem.
- Lista vazia: "Tudo marcado neste ciclo".

### Regras visuais

- Só tokens `--fc-*` e primitivos de `src/components/fc/`. Nada literal.
- Valores e descrições respeitam o modo privacidade (`Money`, `Sensitive`, `AmountText`).
- Confira em 360x780, 390x844 e 430x932, e no desktop em 1440 px: sem rolagem horizontal, alvos de pelo menos 44 px, nada atrás da tab bar ou da área segura, valores grandes sem quebrar.
- Situação sempre em texto também, não só na cor. Leitor de tela anuncia o item junto do chip ("Trabalho, Corrida Exemplo, R$ 18,00"). Respeite movimento reduzido.

### Ações

`src/app/(app)/hoje/transport-actions.ts`, no padrão da Inbox: sessão, Zod, caso de uso, mensagem segura e `revalidatePath('/hoje')`.

### 6. Conector MCP

Domínio novo `transporte` em `tools/domains/transporte.ts` e `transporte-deps.ts`, ligado em `registry.ts` e `service.ts`:

- `consultar_transporte` (leitura, sem argumentos): o mesmo `TransportOverview`, com nomes em português e valores em reais. A descrição diz para não refazer as contas.
- `marcar_finalidade_de_transporte` (escrita): `{ ids: string[] (1 a 100), finalidade: 'trabalho' | 'pessoal' | null }`. Devolve os alterados com a finalidade anterior. A descrição diz para usar só quando o dono disser a finalidade, nunca pela sugestão sozinha.
- Em `importar_lancamentos`, mude só a descrição de `tags`: além da forma de pagamento, aceita `trabalho` ou `pessoal` em gasto de transporte.

Atualize a contagem de tools em `docs/integrations/mcp.md` pelo número real do registro.

### 7. Dados

Sem migration: as tags já existem. Não faça carga retroativa; o histórico fica "a marcar" e só o ciclo atual aparece na lista. Registre um ADR curto (próximo número livre) com a decisão: finalidade por tags, e não coluna nova, porque captura, regras, importação e conector já gravam tags. Diga nele quando rever: se surgir uma terceira finalidade ou relatório pesado por finalidade.

No seed de `scripts/testers/`, acrescente uma linha `FLEX` em `transporte` e alguns gastos sintéticos marcados e a marcar. Preserve a linha que já existe em `app-taxi` e a idempotência.

### 8. Casos de borda para testar

- Corrida cobrada e estornada por inteiro no mesmo dia: fora da lista, zero no total, zero na média.
- Estorno parcial ligado; reembolso dividido entre transporte e outra categoria; estorno sem vínculo; estorno neste ciclo de gasto do ciclo anterior.
- Tags `Trabalho`, ` trabalho `, `lazer`, e as duas finalidades juntas.
- Marcar um lançamento `RECONCILED` e uma compra em cartão: só as tags mudam; saldo, fatura e situação ficam iguais.
- Corrida na categoria mãe, na subcategoria e em subcategoria arquivada; IPVA `NON_MONTHLY` fora.
- Ciclo virtual herdado (teto herdado), ciclo que vira o ano, feriado no meio, folga, ajuste `true` num sábado e `false` num dia útil.
- Hoje presencial e não presencial; primeiro e último dia do ciclo; nenhum dia que falta; teto estourado; teto zero; sem linha.
- Duas regras com `perDayCents` e dias em comum; regra encerrada antes do ciclo; regra que começa no meio dele.
- 21h30 em São Paulo ainda é o mesmo dia.
- Lote com id de outro usuário, de outra categoria ou repetido: nada é gravado.
- Repetir a mesma marcação não regrava; "Desfazer" do lote devolve cada item ao que era.

### 9. Testes

- Domínio: `purpose` e `overview`, com o exemplo da seção 3 e os casos da seção 8. Cobertura de `domain/` acima de 80%.
- Aplicação com repositórios em memória (`ledger/testing` para o ledger), incluindo a igualdade da RN-04 contra `getFlex`.
- Tela por `renderToStaticMarkup`, como em `hoje.test.ts`: os cinco estados, modo privacidade e falha isolada. Ajuste os mocks de `page.test.ts`.
- Tools: formato, reais, escrita só com `MCP_WRITE_ENABLED`, erros em português.
- Os testes atuais de Flex, orçamento, ledger e estornos passam sem mudar o que esperam.

Só dados sintéticos, em código, testes, docs, task, ADR e commit. O repositório é público: nada de nome de pessoa, empresa, trajeto ou valor real.

### 10. Critérios de aceite

- [ ] CA-01: no iPhone, o cartão é o segundo bloco da Hoje e responde às três perguntas do objetivo sem toque.
- [ ] CA-02: o exemplo da seção 3 dá exatamente os números da tabela.
- [ ] CA-03: o total do cartão é igual ao de Planejar para a mesma linha `FLEX`.
- [ ] CA-04: marco um gasto com um toque e todas as sugestões com outro, e desfaço os dois.
- [ ] CA-05: marcar não muda saldo, fatura, categoria, situação, Flex nem Disponível.
- [ ] CA-06: trabalho + pessoal + a marcar = gasto total, sempre.
- [ ] CA-07: tela e `consultar_transporte` usam o mesmo caso de uso e dão os mesmos números.
- [ ] CA-08: sem estouro nas quatro larguras, alvos de 44 px e modo privacidade completo, conferidos em navegador no ambiente de testadores, com o que foi visto anotado na task.
- [ ] CA-09: nenhuma migration, dependência nova ou dado real no diff.
- [ ] CA-10: `npm run lint`, `npm run typecheck`, `npm test`, `npm run format:check`, `npm run guard:data` e `npx next build` passam.

### 11. Entrega

1. Crie a task em `.agents/tasks/active/` com o próximo id livre da série `FC2-EX`, no modelo `_template.md`, com estas regras e critérios.
2. Ordem sugerida: `dominio-financeiro` (domínio e leitura), `api-servidor` (casos de uso, ação e tools), `telas-produto` (cartão e sheet), `qa-revisor`.
3. Atualize `docs/domain/` (página nova `transporte.md` e o índice), `docs/ui/padroes-de-tela.md`, `docs/integrations/mcp.md`, `PLANS.md` e `CONTEXT.md`.
4. Um commit local no padrão da casa. **Não faça push, deploy, nem rode nada contra o banco de produção sem eu confirmar.**
5. No fim, me diga em poucas linhas: o que mudou, o que o QA achou, o que não deu para conferir e o que devo testar no iPhone.

---

## Execução

### Estado do repositório no início

Branch `feat/fc2-painel-claude`, topo `323978c`, sem mudança local além desta task e da `FC2-EX-38` no backlog. Desde `ed18709` entraram as EX-26 a EX-36 (telas, formulários e schemas HTTP). Em `budget`, `income`, `ledger` e `recurring` só mudaram arquivos `http/` (mensagens de formulário e leitura de valores); nenhum arquivo citado na seção 2 para o domínio mudou.

### Domínio e leitura (dominio-financeiro)

- Módulo `src/server/modules/transport/`: `domain/` (`purpose`, `categories`, `overview`, `errors`), `application/` (`get-transport-overview`, `mark-purpose`, `ports`), `infra/default-deps.ts`, `index.ts`.
- `BudgetLedgerRow`: `refundOf.id`, `refundOf.tags` e `allocations[].expense.tags` opcionais, no `select` do Prisma e no repositório em memória (que preenche as tags a partir do gasto original do store). `toFlexTx`, `toFlexTxs` e `computeFlex` não mudaram.
- Docs: `docs/domain/transporte.md`, índice e ADR-034.
- Testes: `purpose.test.ts`, `overview.test.ts` (exemplo da seção 3 e casos da seção 8) e `application/transport.test.ts` (RN-04 contra `getFlex`, regras do lote). 46 testes; cobertura de `domain/` do módulo 99% de linhas e 95% de ramos.

### Casos de uso, ações e tools (api-servidor)

- `src/app/(app)/hoje/transport-actions.ts`: uma ação, `markTransportPurposeAction({ items })`, para o toque único, o lote e o desfazer. Teste em `transport-actions.test.ts`.
- Tools `consultar_transporte` e `marcar_finalidade_de_transporte` (`tools/domains/transporte.ts` e `transporte-deps.ts`), ligadas em `registry.ts` e `service.ts`. O registro tem 117 tools (48 de leitura, 69 de escrita). `tags` de `importar_lancamentos` mudou só na descrição.
- Docs: `docs/integrations/mcp.md`.
- Seed de testadores: linha `FLEX` em `transporte` (100.000) e corridas sintéticas marcadas e uma recarga a marcar, por mês; a linha de `app-taxi` ficou. `npm run testers:db` rodado duas vezes no `fc2_testers` (50 novos, depois 0). A linha criada na primeira execução, com 60.000, foi ajustada para 100.000 pelo caso de uso, só nesse banco.

### Tela (telas-produto)

- `hoje/_components/`: `transport-card.tsx` (cinco estados), `transport-sheet.tsx` (botão, sheet, resposta otimista e "Desfazer"), `transport-list.tsx` (corpo do sheet) e `transport-view.ts` (estado, agrupamento e rótulos, sem soma).
- `available-panel.tsx` ganhou o slot `transport`, entre o hero e "Vence em breve"; `page.tsx` lê o transporte com falha isolada.
- "Dia presencial" no sheet vem de `suggested === 'WORK'` (RN-09), porque o contrato não traz a marca por data.
- O sheet abre em "A marcar" quando há pendência e em "Todos" no "Ver gastos". "Aceitar" envia no máximo 100 itens, o limite do caso de uso.
- Com um dia restante o texto é "Cabe o dia que falta." ou "Não cabe o dia que falta.", no lugar de "Cabem 1 dos 1 dia".
- `transport-card.tsx` e `transport-view.ts` entraram na lista de `components/fc/privacy/privacy.test.ts` que podem formatar dinheiro (o texto é mascarado nos dois).
- Testes em `transport-card.test.ts` e `page.test.ts`. `docs/ui/padroes-de-tela.md` atualizado.

#### Conferência em navegador (CA-08, 31/12/2026)

Ambiente de testadores (porta 3110, `fc2_testers`), Playwright em Chromium e WebKit, só dados fictícios. Servidor encerrado pelo PID 31124 (filho 20236).

| Largura | Visto |
| --- | --- |
| 360x780 | Sem rolagem horizontal; cartão é o segundo bloco e o botão fica acima da tab bar sem rolar; botões do cartão e do sheet com 44 px ou mais; fim da lista do sheet visível. Fluxo completo em WebKit. |
| 390x844 | O mesmo. Fluxo completo em Chromium: marcar um, desfazer, aceitar as sugestões, desfazer, marcar e limpar em "Todos", toque triplo (um só envio), sem rede (volta ao anterior e avisa). |
| 430x932 | Sem rolagem horizontal, alvos de 44 px e valores em uma linha. |
| 1440x900 | Cartão na coluna esquerda sob o hero, caixa à direita, sheet central de 512 px. |

- Nas quatro larguras, o modo privacidade não deixou valor no texto, nos rótulos do cartão nem no HTML do sheet (nome do chip com "valor oculto"). As descrições continuam visíveis, como no resto do app.
- Valores de R$ 9.999.999,99, injetados só no DOM, ficaram em uma linha e dentro do cartão.
- O sheet não fechou e manteve a rolagem ao salvar; o cartão atualizou logo depois da resposta. Os testes deixaram os dados como estavam.
- Só o estado normal apareceu no navegador (mais a lista toda marcada); os outros estados estão cobertos por teste de renderização.


### Decisões

- Na média (RN-08), o gasto vale na data do gasto e já líquido das devoluções ligadas; devolução de gasto de outro ciclo vale na data dela. O "gasto até ontem" da RN-07 segue o texto: total menos o que tem a data de hoje.
- `isPartial` olha os itens da lista (a marcar e de antes de hoje). Devolução de gasto de outro ciclo não tem item e não torna a média parcial.
- Média que arredonda para zero deixa `daysThatFit` em `null`.
- `markTransportPurpose`: "já está na finalidade pedida" é `purposeOf(tags) === purpose`; por isso `null` num gasto com as duas finalidades não regrava.
- Erros em `TransportError`: `TRANSPORT_INVALID_INPUT`, `TRANSPORT_TXN_NOT_FOUND`, `TRANSPORT_NOT_TRANSPORT`.

- A escrita por tool muda só tags: fica fora de `PERIOD_PARAM_TOOLS` e `PERIOD_NOTICE_TOOLS` (não move saldo) e sem `clientRequestId`, porque repetir a mesma marcação não regrava. Uma repetição devolve `alterados` vazio, sem as finalidades anteriores da primeira chamada.
- `consultar_transporte` devolve todos os gastos do ciclo, sem o limite de 50 itens do ADR-025, porque a especificação pede o mesmo `TransportOverview`. `situacao` segue `consultar_orcamento` (`OK`, `WARN`, `OVER`).

### Divergências

- A RN-02 deixa de fora a subcategoria com linha própria em outro balde. A visão aplica isso; a marcação confere só a árvore `transporte`, porque `markTransportPurpose` não recebe `today` e os baldes são do ciclo. Marcar um IPVA pelo id grava a tag e não muda número nenhum.

### Pendências

- O `select` novo do Prisma foi exercitado por `getTransportOverview` no `fc2_testers`.
- Com o sheet aberto, o `Toaster` fica fora da árvore de acessibilidade (`aria-hidden` do diálogo modal): o leitor de tela não anuncia o toast nem alcança "Desfazer"; o toque funciona e tocar no chip de novo desfaz. Pede ajuste nos primitivos `Sheet`/`Toast` (`ui-design-system`).
- O toast cobre por alguns segundos o título e o botão Fechar do sheet.
- Depois que o item marcado sai de "A marcar", o foco vai para o próprio sheet, não para o item seguinte.
- Não conferido: iPhone real (Safari, área segura, desfoque), VoiceOver e teclado no desktop além do Esc.
- `uow.findTransaction` lê sem travar a linha: uma edição de tags do mesmo lançamento entre a leitura e a gravação seria sobrescrita.

## Validação

Domínio e leitura (31/12/2026): `npm run lint` e `npm run typecheck` sem erros; `npm test` com 4120 testes passando e 104 pulados (300 arquivos, 11 pulados); `npm run guard:data` com 196 testes passando; `prettier --check` nos arquivos alterados sem apontamentos.

Casos de uso, ações e tools (31/12/2026): `npm run lint` e `npm run typecheck` sem erros; `npm test` com 4127 testes passando e 104 pulados (302 arquivos, 11 pulados); `npm run guard:data` com 196 testes passando; `prettier --check` nos arquivos alterados sem apontamentos. `npx next build` e conferência em navegador não foram feitos nesta etapa.

Tela (31/12/2026): `npm run lint` e `npm run typecheck` sem erros; `npm test` com 4141 testes passando e 104 pulados (303 arquivos, 11 pulados); `npm run guard:data` com 196 testes passando; `prettier --check` nos arquivos alterados sem apontamentos. `npx next build` não foi rodado nesta etapa.

## Parecer do qa-revisor

**Veredito (31/12/2026): APROVADO COM RESSALVAS.** Nenhum bloqueante.

### Critérios de aceite

| CA | Situação | Evidência |
| --- | --- | --- |
| CA-01 | Atendido (conferência do implementador) | slot em `available-panel.tsx` entre hero e "Vence em breve"; tabela de larguras acima; sem aparelho real |
| CA-02 | Atendido | `overview.test.ts`, exemplo de referência; refeito à mão: 35500, 24500, floor(27000/11)=2454, floor(25000/10)=2500, min(11, 10)=10, parcial |
| CA-03 | Atendido | `transport.test.ts` (RN-04) e `transport.qa.test.ts` (IPVA em outro balde, reembolso dividido, ciclo anterior) contra `getFlex().watch` |
| CA-04 | Atendido no toque; ver ressalva 2 | fluxo em navegador registrado acima; `transport.test.ts` (desfazer em lote) |
| CA-05 | Atendido | `transport.test.ts` (conciliado e cartão: só tags e `userLocked`); `transport.qa.test.ts` (`toFlexTxs` igual antes e depois) |
| CA-06 | Atendido | `overview.ts` distribui cada fatia uma única vez; 500 combinações em `transport.qa.test.ts` |
| CA-07 | Atendido | tela e tool chamam `getTransportOverview`; `transporte.test.ts` |
| CA-08 | Atendido conforme registro do implementador; não refeito | tabela acima |
| CA-09 | Atendido | sem diff em `prisma/`, `package.json` e lock; `guard:data` passa; textos sintéticos |
| CA-10 | Atendido com a exceção local conhecida | ver comandos; `format:check` do repositório inteiro acusa 19 arquivos por CRLF, nenhum desta task |

### Ressalvas

Importantes:

1. **"A marcar" sem item** (`overview.ts`, linhas 175, 191 e 234): devolução, neste ciclo, de gasto a marcar de outro ciclo entra em `unmarkedCents` sem item na lista, com `pendingCount` 0 e `isPartial` falso. O cartão mostra "A marcar −X" e o sheet não tem o que marcar. Segue a RN-05 ao pé da letra, mas contraria a intenção dela. Como o histórico nasce a marcar, pode aparecer no primeiro ciclo. Contorno: marcar o gasto antigo pelo conector, com o id. Teste `it.fails` em `transport.qa.test.ts`. Decisão do dono.
2. **Toast fora da árvore de acessibilidade com o sheet aberto** (`transport-sheet.tsx`): leitor de tela não ouve o sucesso nem o erro e não alcança "Desfazer"; o desfazer em lote não tem outro caminho. Task para `ui-design-system`; o dono precisa saber.
3. **Entrega incompleta**: a seção 11 pede atualizar `PLANS.md` e `CONTEXT.md`, que não mudaram.

Menores:

4. Gasto igual ao teto em dia presencial (`transport-card.tsx`, linhas 36 e 42): barra em cor de estouro sem texto de situação. Teste `it.fails` em `transport-card.qa.test.ts`.
5. A marcação aceita subcategoria fora do transporte do ciclo (`mark-purpose.ts`, linha 43): só grava a tag, sem efeito nos números.

### Divergências dos implementadores

Aceitas: (a) marcar a árvore inteira; (b) lista do ciclo sem o limite de 50; (c) sem `clientRequestId` e fora da trava de período; (d) "dia presencial" por `suggested === 'WORK'`, equivalente por construção; (e) texto com um dia; (f) dois arquivos na lista de `privacy.test.ts`, com os valores mascarados e testados (a lista é por arquivo, então usos futuros neles não são barrados pela guarda); (g) teto de 100.000 no seed. Levar ao dono: (h), ressalva 2.

### Comandos

- `npm run lint` e `npm run typecheck`: sem erros.
- `npm test`: 305 arquivos passando e 11 pulados; 4145 testes passando, 2 `expected fail`, 104 pulados.
- `npm run guard:data`: 196 passando.
- `prettier --check --end-of-line auto` nos arquivos alterados e novos: sem apontamentos.
- `npx next build` (banco inexistente): passou.
- Cobertura do módulo `transport`: `domain/` 99% de linhas e 95% de ramos.
- Registro de tools: 117 (48 de leitura, 69 de escrita), igual à documentação.

### Não verificado

Navegador e larguras (não refeitos), iPhone real, VoiceOver, `select` do Prisma e seed (não reexecutados), e a lógica otimista de `useMarking`, sem teste unitário.

## Fechamento (orquestrador, 2026-12-31)
- Achado 4 do QA corrigido: gasto igual ao teto agora diz "teto atingido" em texto; o teste do QA deixou de ser `it.fails`.
- Achado 3: `PLANS.md` e `CONTEXT.md` atualizados.
- Achado 2: virou a task `FC2-EX-39` (primitivos de sheet e toast).
- Achado 1 (devolução, neste ciclo, de gasto a marcar de outro ciclo entra em "A marcar" sem item na lista): o código segue a RN-05 como escrita; fica com o dono decidir. O `it.fails` que o reproduz continua na suíte.
- Achado 5 e divergências (a) a (g): aceitos pelo QA, mantidos.
- Não conferido: iPhone real, VoiceOver, e os estados sem teto, estourado, sem regra e sem dia presencial em navegador (só teste de renderização).

## Ajuste pós-fechamento (2026-12-31): devolução de gasto antigo a marcar

Decisão do dono sobre o achado 1 do QA: "Mostrar na lista".

- A parte ligada de uma devolução cujo gasto é de outro ciclo e está sem finalidade (ou com as duas) vira item marcável, com o id da devolução e valor negativo, somado à sobra sem vínculo se houver. A finalidade é a das tags da devolução, a sugestão vem da data dela, e o item conta em `pendingCount` e `isPartial`. Gasto antigo com finalidade continua herdando, sem item; devolução de gasto do ciclo não mudou.
- `markTransportPurpose` recusava devolução sem categoria de transporte (por exemplo, entrada sem categoria ligada a uma corrida); agora aceita também a devolução ligada, por `refundOfId` ou por partes, a um gasto da árvore `transporte`.
- Total, `spentCents` e a igualdade com o Flex não mudaram.
- O `it.fails` de `transport.qa.test.ts` virou `it`, com os casos novos no mesmo arquivo.

**Parecer do qa-revisor sobre o ajuste (commit `bee44a0`, 2026-12-31): APROVADO**, sem achados. Conferido no código e nos testes: a devolução vira item com o id dela; marcar move o valor de "a marcar" para a finalidade; original já marcado continua herdando e não aparece; trabalho + pessoal + a marcar = total; `spentCents` é a mesma soma de fatias de antes. A permissão nova em `mark-purpose.ts` recusa devolução ligada só a outra categoria e, por teste acrescentado, vínculo que aponte para gasto de outro usuário. Devolução dividida entre transporte e outra categoria é aceita, o que é correto: a parte de transporte aparece na lista, e a marcação só muda as tags da devolução. `npm test` 4249 aprovados e 104 pulados, lint e typecheck sem erro. Não conferido: a marcação em navegador e contra banco real.
