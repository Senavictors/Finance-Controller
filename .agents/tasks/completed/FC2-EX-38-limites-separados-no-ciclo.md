---
id: FC2-EX-38
title: Limites separados no ciclo (Transporte, Comida fora, Lazer e outros)
status: completed
type: feature
owner: orquestrador
depends_on: [FC2-EX-37]
created_at: 2026-12-31
updated_at: 2026-12-31
affected_modules: [budget, tools, app-hoje, app-planejar]
related_use_cases: []
related_adrs: [ADR-022, ADR-025]
---

# FC2-EX-38 — Limites separados no ciclo (Transporte, Comida fora, Lazer e outros)

## Origem
Pedido do dono em 2026-12-31. O texto abaixo é a especificação dele, na íntegra (dados fictícios). Regras (RN), casos de borda e critérios de aceite (CA) valem como estão escritos.

---

## Especificação: limites separados no ciclo (Transporte, Comida fora, Lazer e outros)

Você está no repositório Finance Controller 2.0. Leia primeiro `CLAUDE.md`, `AGENTS.md`, `.agents/context/CONTEXT.md`, a Constituição em `.agents/test-onboarding.md`, `docs/domain/flex.md` e o ADR-022. Siga o fluxo da casa: orquestrador, papéis de `.claude/agents/`, um arquivo de task e parecer do `qa-revisor`.

Este texto foi escrito a partir do commit `ed18709` (28/12/2026). Antes de começar, rode `git status` e `git log -5 --oneline`. Se houver trabalho local não enviado ou commits mais novos nos arquivos citados, adapte ao código atual e me diga o que mudou. Se algo aqui contradisser o código ou um ADR de um jeito que a seção 7 não resolve, pare e pergunte.

Existe outra tarefa minha, a do cartão de transporte na Hoje (módulo `transport`, tool `consultar_transporte`). Ela pode já ter sido feita ou não. Esta aqui funciona nos dois casos; a seção 5 diz o que muda. Se ela estiver em andamento em outra sessão, pare e me avise: as duas mexem nos mesmos arquivos.

### 1. Objetivo

Hoje existe um número só, o do Flex. Um churrasco diminui o mesmo "posso gastar" que eu olho para decidir uma corrida. Quero que cada limite responda por si:

1. abrir o app no iPhone e ver, por limite, quanto gastei, quanto resta e se estou acima do ritmo;
2. um gasto de lazer não mexer no que resta de transporte;
3. ao registrar um gasto pelo Claude, a resposta já trazer como ficou o limite daquele gasto.

O total do Flex continua existindo, em segundo plano.

### Fora de escopo

- Mudar a conta do Flex, do Disponível, do ritmo geral, da sugestão de Flex, do custo de vida ou dos relatórios.
- Mudar o que a linha de uma categoria soma: ela segue incluindo as subcategorias (decisão da seção 2).
- Passar sobra ou estouro de um ciclo para o outro.
- Tela de histórico de limites, notificação e aviso na captura rápida.
- Pluggy ou Open Finance dentro do sistema. Migration e dependência nova.

### 2. O que já existe e a decisão de modelo

| Peça | Onde |
| --- | --- |
| Gasto, limite, percentual e situação por linha `FLEX` (80% e 100%) | `computeFlex().watch` e `limitStatus` em `src/server/modules/budget/domain/flex.ts` |
| Linhas `FLEX` com categoria e valor viram limites e somam as subcategorias | `watchlistsFromLines` em `budget/domain/buckets.ts` |
| Ciclo, linhas e herança de um ciclo para outro | `getBudgetCycle` e `getFlex` em `budget/application/` |
| Livre do ciclo, limitado pelo Flex ou pelo caixa | `getAvailable` |
| Cartão "Vigiadas" em Planejar, sem o restante | `src/components/planejar/budget-section.tsx` |
| Invólucro que acrescenta um bloco à resposta de várias tools | `withPeriodLock` em `src/server/modules/tools/period-lock.ts` |

Faltam três coisas: o restante por limite, um limite para o que não tem linha e mostrar isso na Hoje e na resposta das escritas.

**Decisão 1: a sobra vira limite, calculada.** "Lazer e outros" vale o Flex menos os limites principais. Não é linha gravada. Assim os limites sempre fecham com o Flex e nada precisa ser cadastrado.

**Decisão 2: subcategoria com linha própria é um limite dentro do limite da mãe.** O gasto em Restaurantes continua contando em Comida fora e também no sublimite de Restaurantes. Não desconte da mãe. Descontar mudaria o gasto de linhas que já existem, apagaria avisos de 80% e 100% que hoje aparecem, recalcularia ciclos passados (eles são lidos na hora, não guardados) e faria uma linha em "Aplicativo e táxi" esvaziar o total de Transporte. O que se corrige é a soma: o valor do sublimite não entra de novo no total reservado.

### 3. Regras de negócio

**RN-01. Limite principal.** Linha `FLEX` com categoria e `plannedCents > 0`, sem nenhum ancestral que também tenha uma linha assim.

**RN-02. Sublimite.** A mesma linha, quando algum ancestral tem limite. O pai dele é o ancestral mais próximo com limite. Use a mesma linhagem de `watchlistsFromLines`, para o parentesco e a soma nunca divergirem.

**RN-03. Gasto do limite.** É o de `computeFlex().watch`, sem recalcular. `restante = limite - gasto` e pode ser negativo.

**RN-04. Lazer e outros.** `limite = max(0, Flex - soma dos limites principais)` e `gasto = gasto do Flex - soma dos gastos dos limites principais`. Inclui gasto sem categoria. O gasto pode ficar negativo por devolução. Com Flex zero, esse limite não existe.

**RN-05. Nome.** "Lazer e outros". Se houver linha `FLEX` com valor na categoria de chave `lazer`, ele passa a se chamar "Outros gastos".

**RN-06. Linhas que somam mais que o Flex.** `overAllocatedCents = max(0, soma dos limites principais - Flex)`, só quando o Flex é maior que zero. A tela avisa; nada é bloqueado nem ajustado sozinho.

**RN-07. O que cabe no sublimite.** `availableCents = min(restante dele, availableCents do pai)`. No limite principal e em Lazer e outros, é o próprio restante.

**RN-08. Ritmo e situação.** Situação por `limitStatus`. `pace = gasto * dias do ciclo / (limite * dia do ciclo)`; `null` com limite zero. `idealSpentTodayCents` pela mesma fórmula do Flex.

**RN-09. Independência.** Um gasto muda só o limite da categoria dele, os sublimites dela e, se não houver linha, Lazer e outros. O estouro de um limite não diminui o restante dos outros. A tela mostra a diferença em um aviso: `uncoveredCents = max(0, soma dos restantes positivos dos limites principais e de Lazer e outros - max(0, livre do Disponível))`. Ele aparece quando algum limite estourou ou quando o caixa é menor que o Flex.

**RN-10. Fechamento.** Sem `overAllocatedCents`, a soma dos restantes dos limites principais e de Lazer e outros é igual, ao centavo, ao restante do Flex.

**RN-11. O que não vira limite.** Linha `FLEX` sem categoria ou com valor zero: não há gasto para medir, então o valor dela continua dentro de Lazer e outros. Linhas `FIXED` e `NON_MONTHLY` ficam de fora, como hoje.

**RN-12. Dinheiro e datas.** Centavos inteiros; `today` é parâmetro; nenhuma soma na tela nem na tool.

### Exemplo de referência (dados fictícios; use como teste)

Ciclo de 05/10/2026 a 04/11/2026, hoje 20/10/2026 (dia 16 de 31). Flex 300000, livre do Disponível 124500.

| Limite | Valor | Gasto | Restante | Situação |
| --- | --- | --- | --- | --- |
| Transporte | 60000 | 35500 | 24500 | `OK` |
| Comida fora | 90000 | 70000 | 20000 | `OK` |
| Restaurantes, dentro de Comida fora | 40000 | 38000 | 2000 | `WARN` |
| Lazer e outros | 150000 | 70000 | 80000 | `OK` |

- Gasto do Flex: 175500. Restante do Flex: 124500 = 24500 + 20000 + 80000.
- Total reservado nas linhas: 150000, e não 190000.
- Churrasco de 12000 em lazer: só Lazer e outros muda, para 82000 de gasto e 68000 de restante.
- Com o livre limitado pelo caixa em 90000: `uncoveredCents` = 34500.

### 4. Backend

Função pura nova em `budget/domain/limits.ts`, exportada por `budget/index.ts`:

```ts
interface SpendingLimit {
  key: string // `line:<id da linha>` ou 'rest'
  kind: 'CATEGORY' | 'REST'
  lineId: string | null
  categoryId: string | null
  label: string // nome da linha, ou o da RN-05
  parentKey: string | null
  limitCents: number
  spentCents: number
  remainingCents: number // pode ser negativo
  availableCents: number // RN-07
  pct: number
  pace: number | null
  idealSpentTodayCents: number
  status: FlexStatus
}

interface LimitsResult {
  items: SpendingLimit[] // principais na ordem das linhas, cada um seguido dos sublimites; 'rest' por último
  allocatedCents: number // soma só dos principais
  overAllocatedCents: number
  /** Categorias que formaram o gasto de 'rest', do maior para o menor. */
  restCategories: Array<{ categoryId: string | null; spentCents: number }>
}
```

- `FlexView` ganha `limits: LimitsResult`. `FlexResult`, `computeFlex`, `watch` e `byCategory` não mudam de contrato nem de resultado.
- `AvailableView` ganha `limits: LimitsResult & { uncoveredCents: number }`, com o `getFlex` que ela já chama. Nenhuma consulta nova.
- `BudgetCategory` ganha `key` opcional, só para a RN-05; ajuste o `select` do Prisma e o repositório em memória.
- Ciclo herdado usa os limites herdados. O id `inherited:` da linha vale em `lineId`.
- `getPlan` repassa os limites com os nomes das categorias, e o cartão de Planejar usa isso.

### 5. Tela, pensada primeiro para o iPhone

### Cartão "Limites" na Hoje

```text
LIMITES ATÉ 04/11
Transporte                    restam R$ 245,00
[===========|------]
R$ 355,00 de R$ 600,00 · acima do ritmo

Comida fora                   restam R$ 200,00
[==============|---]
R$ 700,00 de R$ 900,00 · acima do ritmo
   Restaurantes                restam R$ 20,00
   R$ 380,00 de R$ 400,00 · Atenção

Lazer e outros                restam R$ 800,00
[========|---------]
R$ 700,00 de R$ 1.500,00 · dentro do ritmo

Total livre no ciclo: R$ 1.245,00
```

- No modo Normal, é o primeiro bloco da tela, acima do hero. No modo Aperto, vem depois do hero (e do cartão de transporte, quando ele existir), porque ali o que vence antes do salário é o mais urgente. A ordem do DOM é a mesma da tela.
- O hero não muda por dentro.
- Se o cartão de transporte já existir, ele continua logo abaixo do hero. No modo Normal passa a ser o terceiro bloco, e isso substitui o "segundo bloco" da outra tarefa. O valor por dia presencial fica só nele: o cartão de limites não mostra valor por dia. Se ainda não existir, não crie nada dele.
- Passe pelo `AvailablePanel`. Só aparece com pelo menos uma linha que seja limite e Flex definido. Sem isso, a Hoje fica como é hoje.
- Sublimite: recuado, sem barra, com o nome do pai no texto para leitor de tela ("Restaurantes, dentro de Comida fora"). O número é `availableCents`. Se for menor que o restante dele, diga "limitado por Comida fora".
- Texto da situação, nesta ordem: "Passou R$ X" com restante negativo; "Limite atingido" com restante zero; "Atenção" a partir de 80%; "acima do ritmo" com `pace > 1`; "dentro do ritmo".
- Avisos embaixo do cartão. Quando `uncoveredCents > 0`: "Os limites somam R$ X a mais do que está livre." Quando `overAllocatedCents > 0`: "As linhas somam R$ X a mais que o Flex", com link para `/planejar`.

### Planejar

- O cartão "Vigiadas" passa a se chamar "Limites" e usa o mesmo componente de linha da Hoje, com restante e sublimites.
- Em Lazer e outros, um "O que entra aqui" que abre a lista de `restCategories` e explica: "É o Flex menos os outros limites. Para mudar, edite o Flex."
- Na lista "Gasto flex por categoria", quando a barra soma subcategorias que também aparecem na lista, acrescente "com as subcategorias". Os números não mudam.
- No texto de ajuda da linha `FLEX`: "Separa um limite para a categoria. Aumentar este limite diminui o de Lazer e outros." Quando a categoria escolhida estiver dentro de outra com limite, diga "Fica dentro do limite de {nome} e não muda Lazer e outros."

### Regras visuais

- Só tokens `--fc-*` e primitivos de `src/components/fc/`. Valores respeitam o modo privacidade.
- Confira em 360x780, 390x844 e 430x932, e no desktop em 1440 px: sem rolagem horizontal, alvos de pelo menos 44 px, nada atrás da tab bar. Nome comprido quebra em até duas linhas e nunca empurra o valor para fora.
- Situação sempre em texto, não só na cor.

### 6. Conector MCP

Nenhuma tool nova.

- **`consultar_orcamento`**: em `linhas`, acrescente `restante` e `dentroDe` (nome do pai ou `null`); `null` onde `gasto` já é `null`. Acrescente `limites`: `itens` (nome, categoria, dentroDe, limite, gasto, restante, cabe, percentual, ritmo, situacao), `reservado`, `acimaDoFlex` e `oQueEntraEmLazerEOutros`.
- **`totais.flexPlanejadoNasLinhas`**, em `consultar_orcamento` e em `definir_flex`: passe a usar `allocatedCents`, sem contar o sublimite de novo.
- **`consultar_disponivel`**: acrescente o mesmo `limites`, com `faltaCobrir` (`uncoveredCents`). A descrição passa a dizer: para "posso gastar com X?", use o limite de X; `podeGastar` é o total do ciclo.
- **Escritas de gasto** devolvem `limitesDoCiclo`. Crie `tools/spending-limits.ts` com `withSpendingLimits(tool)`, no molde de `withPeriodLock`, aplicado por fora dele em `registry.ts`, para: `criar_lancamento`, `lancar_por_texto`, `criar_compra_no_cartao`, `excluir_compra_no_cartao`, `estornar_compra_no_cartao`, `antecipar_parcelas`, `importar_lancamentos`, `importar_arquivo`, `desfazer_importacao`, `desfazer_lancamento_por_texto`, `atualizar_lancamento`, `excluir_lancamento`, `revisar_lancamento`, `revisar_em_lote`, `confirmar_previsto`, `casar_lancamento_com_previsto`, `vincular_estorno`, `desvincular_estorno` e `aplicar_vinculos_de_estorno`.
  - Lê os limites antes e depois da escrita, com o mesmo `today`, e devolve só os que mudaram, com os campos de `itens` e a diferença no gasto: `{ mudaram: [...] }`. Se nada mudou, `{ mudaram: [], motivo: 'O lançamento não conta nos limites deste ciclo.' }`.
  - Fica fora do `once`: na repetição com o mesmo `clientRequestId`, o bloco é lido na hora e nada muda.
  - Não roda com `dryRun: true`.
  - Falha nessa leitura nunca transforma uma escrita feita em erro: devolva `limitesDoCiclo: null` e registre só o nome do erro. Erro da própria escrita sobe igual a hoje.
- Em `INSTRUCTIONS` de `mcp.ts`, acrescente: "Depois de registrar um gasto, diga ao dono o restante de cada limite que veio em limitesDoCiclo.mudaram."

### 7. Dados e decisão

Sem migration e sem carga retroativa. As linhas que já tenho continuam valendo como estão.

Registre um ADR curto (próximo número livre) que complementa o ADR-022. Ele previa revisão se eu pedisse envelopes, e este é o pedido: limites separados, sem rolar sobra entre ciclos e sem obrigar a distribuir cada real. Escreva as duas decisões da seção 2, com o motivo de não descontar a subcategoria. Atualize também o limite de cinco categorias vigiadas, que o código já não aplica.

No seed de `scripts/testers/`, acrescente uma linha `FLEX` em `transporte` e uma em `alimentacao-fora`. As linhas de `app-taxi` e `restaurantes` que já existem viram sublimites. Preserve a idempotência.

### 8. Casos de borda para testar

- Só linha em subcategoria, sem linha na mãe: é limite principal.
- Três níveis com linha; linha `FIXED` no meio; linha da mãe com valor zero (não é limite, e a filha vira principal).
- Sublimite maior que o da mãe, e mãe estourada com sublimite ainda com saldo: `availableCents` fica negativo e a tela diz que a mãe passou.
- Flex zero; Flex menor que a soma das linhas; nenhuma linha `FLEX`; linha `FLEX` sem categoria.
- Gasto sem categoria, em categoria arquivada e em categoria apagada: Lazer e outros.
- Estorno maior que o gasto num limite; reembolso dividido entre dois limites.
- Previsto, fora do orçamento, ocorrência de série e categoria `FIXED`: não mexem em nenhum limite.
- Compra parcelada: só a parcela do ciclo. Lançamento do ciclo passado: `mudaram` vazio.
- Trocar a categoria de um gasto de lazer para transporte: dois limites mudam, em sentidos opostos.
- Ciclo virtual herdado, ciclo que vira o ano, primeiro e último dia, 21h30 em São Paulo.
- Lote de importação com vários limites; `dryRun`; repetição com o mesmo `clientRequestId`; falha simulada na leitura dos limites depois de gravar.

### 9. Testes

- Domínio: `limits.ts` com o exemplo da seção 3 e os casos acima, mais uma verificação da RN-10 com várias combinações de linhas e gastos. Cobertura de `domain/` acima de 80%.
- Aplicação: `getFlex` e `getAvailable` com repositório em memória, confirmando que `watch`, `spentCents`, `freeCents` e `pace` são os mesmos de antes.
- Tela por `renderToStaticMarkup`: Normal, Aperto, sem linhas, estourado, sublimite e modo privacidade. Ajuste os mocks de `page.test.ts` e os objetos de `hoje.test.ts`.
- Tools: campos novos, só os limites alterados, falha isolada, `MCP_WRITE_ENABLED` e nada perdido na resposta original.
- Se o módulo `transport` já existir: o gasto e o teto dele são iguais aos do limite de Transporte.
- Os testes atuais de Flex, orçamento, Disponível e sugestão passam sem mudar o que esperam.

Só dados sintéticos, em código, testes, docs, task, ADR e commit. O repositório é público: nada de nome de pessoa, empresa, trajeto ou valor real.

### 10. Critérios de aceite

- [ ] CA-01: no iPhone, em modo Normal, vejo sem tocar em nada quanto resta de cada limite.
- [ ] CA-02: o exemplo da seção 3 dá exatamente os números da tabela.
- [ ] CA-03: um gasto de lazer não muda gasto, restante nem situação de Transporte.
- [ ] CA-04: os restantes somam o restante do Flex, e nenhum valor é contado duas vezes nos totais.
- [ ] CA-05: gasto e situação das linhas que já existem ficam iguais aos de antes, neste ciclo e nos passados.
- [ ] CA-06: registrar um gasto pelo conector devolve só o limite que mudou, já com o restante novo.
- [ ] CA-07: Hoje, Planejar e conector dão os mesmos números.
- [ ] CA-08: sem estouro nas quatro larguras e modo privacidade completo, conferidos em navegador no ambiente de testadores, com o que foi visto anotado na task.
- [ ] CA-09: nenhuma migration, dependência nova ou dado real no diff.
- [ ] CA-10: `npm run lint`, `npm run typecheck`, `npm test`, `npm run format:check`, `npm run guard:data` e `npx next build` passam.

### 11. Entrega

1. Crie a task em `.agents/tasks/active/` com o próximo id livre da série `FC2-EX`, no modelo `_template.md`, com estas regras e critérios.
2. Ordem sugerida: `dominio-financeiro` (domínio e leitura), `api-servidor` (tools), `telas-produto` (Hoje e Planejar), `qa-revisor`.
3. Atualize `docs/domain/flex.md`, `docs/domain/disponivel.md`, `docs/ui/padroes-de-tela.md`, `docs/ui/planejar.md`, `docs/integrations/mcp.md`, `PLANS.md` e `CONTEXT.md`. Em `padroes-de-tela.md`, escreva a ordem da Hoje: no Normal, limites, hero, cartão de transporte (quando existir), vencimentos; no Aperto, hero, cartão de transporte (quando existir), limites, vencimentos.
4. Um commit local no padrão da casa. **Não faça push, deploy, nem rode nada contra o banco de produção sem eu confirmar.**
5. No fim, me diga em poucas linhas: o que mudou, o que o QA achou, o que não deu para conferir e o que devo testar no iPhone.

---

## Execução

### Estado do repositório no início

Branch `feat/fc2-painel-claude`, HEAD `a89dfaa` (FC2-EX-37); a única mudança local era a movimentação desta task de `backlog/` para `active/`. O texto foi escrito em `ed18709`; desde então entrou o módulo `transport`, que já existe (vale o caso "o cartão de transporte já existe" da seção 5) e acrescentou campos opcionais em `BudgetLedgerRow`. Nada disso exigiu mudar o desenho dos limites. Não há teto de cinco categorias vigiadas no código.

### Domínio e leitura (dominio-financeiro)

- `budget/domain/limits.ts`: `computeLimits` e `uncoveredLimitsCents`, exportados por `budget/index.ts`. `lineage` e `parentMap` de `buckets.ts` passaram a ser exportados (só dentro do módulo).
- `FlexView.limits`, `AvailableView.limits` (com `uncoveredCents`) e `PlanView.flex.limits` (com `categoryName` por item e `name` em `restCategories`). `BudgetCategory.key` opcional, lido no `select` do Prisma; o repositório em memória já repassa os campos da categoria.
- `computeFlex`, `FlexResult`, `watch` e `byCategory` sem alteração.
- ADR-035; `docs/domain/flex.md` e `docs/domain/disponivel.md`.
- Testes: `budget/domain/limits.test.ts` (exemplo da seção 3, casos de borda e RN-10 em 2.000 combinações geradas), `budget/application/limits.test.ts`, dois casos em `get-plan.test.ts` e um de paridade em `transport.test.ts`. Em `hoje.test.ts` e `planejar.test.ts` entrou só o campo `limits` nas fixtures, sem mudar expectativas.

### Casos de uso, ações e tools (api-servidor)

- `tools/spending-limits.ts`: `withSpendingLimits` (19 escritas, aplicado por fora de `withPeriodLock` em `registry.ts`), formatação `limitsOut` e os nomes de categoria.
- `tools/domains/planejamento.ts`: `limites` em `consultar_orcamento` e `consultar_disponivel` (este com `faltaCobrir`), `restante` e `dentroDe` nas linhas, `flexPlanejadoNasLinhas` por `allocatedCents` e descrições.
- `tools/mcp.ts`: frase de `limitesDoCiclo` em `INSTRUCTIONS`. Registro continua com 117 tools.
- `scripts/testers/seed.ts`: linha `FLEX` "Comida fora" (`alimentacao-fora`, R$ 900,00). Transporte (R$ 1.000,00) mantido; reservado R$ 2.800,00 de R$ 3.500,00, sobram R$ 700,00 para "Lazer e outros".
- Testes em `tools/spending-limits.test.ts`; `docs/integrations/mcp.md`.
- Custo medido no `fc2_testers`: um `getFlex` faz 10 consultas; cada escrita embrulhada faz 20 a mais (antes e depois), e nenhuma em simulação.

### Tela (telas-produto)

- `src/components/limits/limit-list.tsx`: linha de limite e de sublimite, compartilhada pela Hoje e por Planejar (só primitivos e tokens).
- Hoje: `_components/limits-card.tsx` e `available-panel.tsx` (Normal: limites, hero, transporte, vencimentos; Aperto: hero, transporte, limites, vencimentos).
- Planejar: "Vigiadas" virou "Limites", "O que entra aqui" em Lazer e outros, "com as subcategorias" e os dois textos de ajuda da linha Vigiada. `page.tsx` passa a ler `listCategoryTree` para o parentesco (`components/planejar/category-parents.ts`), porque o `PlanView` não o traz.
- Testes: `hoje/limits-card.test.ts` e `planejar/limits.test.ts`; mock do repositório de categorias em `planejar.test.ts`. `page.test.ts` e `hoje.test.ts` não precisaram de outra mudança.
- Seed: o Flex do ciclo passou de R$ 3.500,00 para R$ 12.000,00 (linhas e gastos sem mudança). Com R$ 12.000,00: Lazer e outros R$ 9.200,00, restam R$ 3.671,82 em 2026-12-31.
- Docs: `docs/ui/padroes-de-tela.md` e `docs/ui/planejar.md`.

#### Conferência em navegador (CA-08), 2026-12-31

Chromium do Playwright contra `npm run testers:dev` (porta 3110, database `fc2_testers`), com medição do DOM e capturas fora do Git. Larguras 360x780, 390x844, 430x932 e 1440x900, Hoje e Planejar. O servidor (PID 8844, e os pais 5060, 25300 e 13236) foi encerrado pelo PID.

- **360x780:** sem rolagem horizontal; nada fora do cartão; "Transporte por aplicativo" em duas linhas; no estado normal o cartão de limites inteiro (até y=618) fica acima da tab bar (topo 704) sem rolar; no fim da rolagem o conteúdo termina acima da tab bar.
- **390x844:** o mesmo; cartão até y=597, tab bar em 768; todos os limites e o total livre visíveis sem tocar.
- **430x932:** o mesmo; cartão até y=597, tab bar em 856.
- **1440x900:** sem rolagem horizontal; limites, hero e transporte na coluna da esquerda, caixa na da direita; a navegação é lateral.
- **Ordem (Normal):** limites, hero, transporte, medida pela posição nas quatro larguras.
- **Alvos:** "O que entra aqui" e "Ajustar em Planejar" com 44 px de altura. O cartão de limites não tem outro alvo.
- **Nome comprido:** com texto e valor longos injetados no DOM (o seed não tem linha com nome comprido), o nome ficou em duas linhas com reticências e o valor continuou dentro do cartão nas quatro larguras.
- **Privacidade:** nenhum valor visível em Hoje e Planejar nas quatro larguras.
- **Estouro** (Flex R$ 3.500,00): "Passou R$ 4.828,18" em Lazer e outros e o aviso dos limites acima do livre. **Linhas acima do Flex** (Flex temporário de R$ 2.000,00, desfeito): os dois avisos e o link.
- **Normal** (Flex R$ 12.000,00): "Atenção" em Mercado, "dentro do ritmo" nos demais, sem avisos.
- **Planejar:** "com as subcategorias" em Transporte e Alimentação fora; no sheet, Combustível mostra "Fica dentro do limite de Transporte..." e Lazer o texto padrão.

### Decisões

- (dominio-financeiro) `restCategories` só lista categorias com gasto líquido diferente de zero e fica vazia com Flex zero (não há `rest`).
- (dominio-financeiro) `uncoveredCents` existe só em `AvailableView`; `getPlan` não conhece o livre.
- (api-servidor) "Mudou" é mudança de teto, gasto ou `cabe`: um sublimite entra com `diferencaNoGasto: 0` quando a mãe passa a apertar o que cabe nele.
- (api-servidor) Simulação é o `dryRun` já com o padrão do schema; `aplicar_vinculos_de_estorno` simula sem o argumento e é tratada à parte. Argumento inválido não gera leitura.
- (api-servidor) `diferencaNoGasto` é a única subtração feita na tool (duas leituras do domínio, em centavos).

### Divergências

- (dominio-financeiro) `key` em `BudgetCategory` também passa a aparecer em `FlexView.categories` e, por isso, em `GET /api/budget/flex`. É campo a mais; nenhum existente mudou.
- (api-servidor) `flexPlanejadoNasLinhas` passa a ignorar também linha `FLEX` sem categoria (consequência de usar `allocatedCents`, como pede a seção 6).
- (api-servidor) Linha `FLEX` com categoria e valor zero não é limite, mas tem `gasto`: o `restante` dela é o gasto com o sinal trocado.
- (api-servidor) Na repetição com o mesmo `clientRequestId`, o `motivo` diz que o lançamento não conta nos limites, embora ele já conte desde a primeira chamada (texto fixado na seção 6; `jaExistia` acompanha).
- (api-servidor) Em `consultar_disponivel`, categoria arquivada aparece como "Categoria arquivada" (a tool não carrega o nome); `consultar_orcamento` mostra o nome.

### Pendências

- (telas-produto) Modo Aperto não visto em navegador: os saldos sintéticos não permitem chegar nele mudando só Flex e linhas. Ordem e conteúdo cobertos por teste de componente.
- (telas-produto) Não conferidos: iPhone real e WebKit, texto de "limitado por {mãe}" e de mãe estourada em navegador (só testes), contraste medido e leitor de tela real.
- (telas-produto) O `PlanView` não traz o parentesco das categorias; a página lê `listCategoryTree` à parte. Se o papel de domínio preferir, `parentId` em `PlanView.categories` dispensa essa leitura.
- (telas-produto) O chip do sheet e o grupo de "Linhas do orçamento" continuam chamando a linha de "Vigiada"; a task só pede renomear o cartão.
- (dominio-financeiro) Tools, telas, seed de testadores, `docs/ui/`, `docs/integrations/mcp.md`, `PLANS.md` e `CONTEXT.md`: ficam com os próximos papéis. A tabela de `.agents/decisions/README.md` é regenerada pelo `bootstrap-audit` e não foi editada.

## Validação

Domínio e leitura, em 2026-12-31: `npm run lint`, `npm run typecheck` e `npm run guard:data` (196 testes) sem erro; `npm test` com 4183 aprovados, 1 `expected fail` já conhecido e 104 pulados; Prettier nos arquivos alterados sem pendência; cobertura de `limits.ts` de 100% das linhas e 96,66% dos ramos. Não rodados: `next build`, conferência em navegador e a consulta Prisma contra um banco real.

Telas, em 2026-12-31: `npm run lint`, `npm run typecheck` e `npm run guard:data` sem erro; (196 testes); `npm test` com 4222 aprovados e 104 pulados; Prettier nos arquivos alterados sem pendência; `npm run testers:db` no `fc2_testers` sem lançamentos novos. `next build` não rodado.

Tools e seed, em 2026-12-31: `npm run lint`, `npm run typecheck` e `npm run guard:data` (196 testes) sem erro; `npm test` com 4205 aprovados e 104 pulados; Prettier nos arquivos alterados sem pendência; `npm run testers:db` duas vezes no `fc2_testers` (0 lançamentos novos) e `consultar_orcamento` lido desse banco. Não rodados: `next build` e uma escrita pelo conector contra banco real.

## Parecer do qa-revisor

Revisão em 2026-12-31, sobre o trabalho não commitado em `bee44a0`. **Veredito: APROVADO COM RESSALVAS.** Nenhum achado bloqueante e nenhum defeito de cálculo. Ressalvas: fazer o achado 1 antes do commit; CA-01 e parte do CA-08 só se fecham no iPhone do dono (e o modo Aperto, visto só por teste de componente).

### Critérios de aceite

| CA | Situação | Evidência |
| --- | --- | --- |
| CA-01 | atendido no código; iPhone não conferido | `available-panel.tsx:31`; `limits-card.test.ts` (ordem no DOM); medição em 390x844 registrada acima (não refeita) |
| CA-02 | atendido | tabela refeita à mão (355+700+700 = 1.755; 245+200+800 = 1.245; 1.500 reservados; churrasco 820/680; 1.245-900 = 345); `domain/limits.test.ts`, `application/limits.test.ts` |
| CA-03 | atendido | `limits.test.ts` (churrasco não muda os três primeiros itens) |
| CA-04 | atendido | `limits.ts:119-134`; RN-10 em 2.000 combinações; categoria não se repete no ciclo (`upsert-budget-line.ts:59`) |
| CA-05 | atendido | `computeFlex` e `flex.ts` sem diff; nenhum `expect` antigo removido ou alterado |
| CA-06 | atendido | `spending-limits.test.ts`, `spending-limits.qa.test.ts` |
| CA-07 | atendido | os três caminhos saem de `getFlex` → `computeLimits`; nenhuma soma na tela nem na tool |
| CA-08 | parcial | conferência do implementador (não refeita); Aperto, WebKit e aparelho real pendentes |
| CA-09 | atendido | `git diff -- package.json package-lock.json prisma` vazio; `guard:data` 196/196; só dados sintéticos; ADR-022 intacto |
| CA-10 | atendido | ver comandos |

### Comandos (rodados nesta revisão)

- `npm run lint`, `npm run typecheck`: sem erro.
- `npm test`: 4249 aprovados, 104 pulados, 0 falhas (4222 antes dos testes do QA). Depois do último ajuste de formatação, rodados de novo só os arquivos do QA e de `transport` (86/86).
- `npm run guard:data`: 196/196.
- Prettier nos arquivos da task (`--end-of-line auto`): sem pendência. `npm run format:check` local aponta 19 arquivos que a task não tocou (checkout em CRLF; no índice são LF).
- `next build` com `DATABASE_URL` inválida: concluiu.
- Cobertura de `domain/limits.ts`: 100% linhas, 96,66% ramos; `spending-limits.ts`: 100% linhas, 85,36% ramos.

### Testes acrescentados

- `tools/spending-limits.qa.test.ts`: compra parcelada (só a parcela do ciclo), repetição, estorno, exclusão e antecipação no cartão; `lancar_por_texto`; `importar_arquivo`; composição com a trava de período conferido; `consultar_orcamento` em ciclo herdado; as 19 escritas do registro lendo os limites antes de gravar. Todos passam.
- `transport.qa.test.ts`: vínculo para gasto de outro usuário não libera a marcação (ajuste da EX-37).

### Achados

Bloqueantes: nenhum.

Importante:
1. `PLANS.md` e `.agents/context/CONTEXT.md` não foram atualizados (seção 11, item 3). Fazer antes do commit.

Menores:

2. `planejar/page.tsx:38`: se `listCategoryTree` falhar, a ajuda da linha de uma subcategoria passa a dizer "Aumentar este limite diminui o de Lazer e outros", o que é falso (`line-sheet.tsx`). O doc diz só que o texto não aparece. Reprodução: `LineForm` com `categoryParents={}`. Corrigir quando o `PlanView` trouxer o parentesco.
3. `spending-limits.ts:143`: `importar_arquivo` com `dryRun: false` que volta `precisaDeMapeamento` (`importacao.ts:240`) não grava, mas traz `limitesDoCiclo` com o motivo "O lançamento não conta...".
4. `planejamento.ts:917`: `definir_flex` passou a chamar `getFlex` depois de gravar, sem proteção; se a leitura falhar, uma escrita feita volta como erro. É repetível sem efeito duplo.
5. Fora da lista das 19 (a especificação foi seguida), mas podem mudar um limite: `converter_desejo_em_compra`, `aplicar_sugestao_de_transferencia`, `aplicar_sugestao_de_pagamento_de_fatura` e `pagar_parcela_de_emprestimo` (se a categoria for Flex). Levar ao dono.
6. `mcp.ts:22`: a frase pede o "restante"; num sublimite apertado pela mãe o número que vale é `cabe`. Texto fixado pelo dono: levar a ele.

### Divergências e dúvidas

| Ponto | Julgamento |
| --- | --- |
| Sublimite em `mudaram` com `diferencaNoGasto: 0` | aceitar |
| `motivo` na repetição com o mesmo `clientRequestId` | aceitar (texto da especificação; `jaExistia` acompanha) |
| `diferencaNoGasto` calculada na tool | aceitar |
| `flexPlanejadoNasLinhas` ignora linha sem categoria | aceitar |
| Linha com valor zero: `restante` = -gasto | aceitar |
| "Categoria arquivada" em `consultar_disponivel` | aceitar; só o campo `categoria`, os números são iguais |
| `key` a mais em `GET /api/budget/flex` | aceitar (aditivo) |
| Cerca de 20 consultas por escrita | aceitar; é uma leitura antes e uma depois por chamada, não por item |
| `page.tsx` lê `listCategoryTree` | aceitar; mesmo padrão de Lançamentos, árvore limitada a 2 níveis, sem divergir da linhagem do domínio (ver achado 2) |
| "restam -R$ X" com "Passou R$ X" | aceitar (a especificação pede os dois) |
| Aviso de linhas acima do Flex só na Hoje | levar ao dono; repetir em Planejar, onde se corrige, seria útil |
| Rótulo "Vigiada" no chip e no grupo (`components/planejar/ui.ts:37`) | levar ao dono; recomendo trocar por "Limite" |
| Seed com Flex de R$ 12.000,00 | aceitar; idempotente e mostra o estado normal |

### Não verificado

iPhone, WebKit e leitor de tela; modo Aperto e larguras em navegador; consulta Prisma e escrita pelo conector contra banco real; `scripts/testers/seed.ts` não foi executado nesta revisão.

## Fechamento (orquestrador, 2026-12-31)
- Achado 1 do QA: `PLANS.md` e `CONTEXT.md` atualizados.
- Achado 2 corrigido: se a árvore de categorias não puder ser lida, a ajuda da linha `FLEX` diz só "Separa um limite para a categoria.", sem afirmar nada sobre "Lazer e outros".
- Achado 3 corrigido: `importar_arquivo` que só pede o mapeamento das colunas não devolve `limitesDoCiclo`.
- Achado 4 corrigido: em `definir_flex`, falha na leitura dos limites depois de gravar não vira erro; `totais` vem `null`.
- Achados 5 e 6 e os rótulos/avisos de tela: levados ao dono, sem mudança de código.
- As correções 2 a 4 passaram por lint, typecheck e suíte, mas não por nova rodada do QA nem ganharam teste próprio.
- Não conferido: iPhone real, WebKit, leitor de tela, modo Aperto em navegador, escrita pelo conector contra banco real.
