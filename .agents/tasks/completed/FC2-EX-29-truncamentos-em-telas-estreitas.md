---
id: FC2-EX-29
title: Textos e valores cortados em telas de 320 a 412 px
status: completed
type: bug
owner: telas-produto
depends_on: [FC2-EX-26]
created_at: 2026-12-29
updated_at: 2026-12-29
affected_modules: [cartoes, lancamentos, inbox, contas, relatorios, analise, planejar]
related_use_cases: []
related_adrs: [ADR-017, ADR-018]
---

# FC2-EX-29 — Textos e valores cortados em telas de 320 a 412 px

## Contexto
Achado da rodada de testadores com persona de 2026-12-29 (ambiente sintético da FC2-EX-25, ver `docs/ui/testadores.md`). As capturas ficam fora do Git, em `web-agent-testers/runs/<persona>/` na máquina do dono; aqui entram só descrições de layout e comportamento. Achados de agente não são determinísticos: a primeira etapa de toda task é reproduzir.

## Problema
Em celular, vários textos são cortados a ponto de perder a informação:
- Cartões, "Próximas faturas": o vencimento vira "vence 05/0…" em todas as linhas, espremido pela coluna de valores (conferido em captura, 412 px).
- Lançamentos (320 px): os três totais do topo aparecem com reticências; descrições viram duas palavras; o título da tela vira "Lançamen…"; o mês quebra em duas linhas; o placeholder da busca é cortado.
- Inbox (320 px): o título do item em revisão vira "Lançamento s…", e a pessoa revisa sem ver o que é.
- Contas (360 px): o título "Contas" vira "Co…", espremido pelos botões do topo; nomes de conta cortados; as ações "Conferir saldo", "Editar" e "Arquivar" quebram em duas linhas.
- Relatórios: a fileira de períodos abre sem mostrar o chip ativo; na lista mensal o sinal de menos fica numa linha e o valor na seguinte.
- Análise ("Maiores gastos") e Planejar (recorrências, atrasados): nomes cortados sem forma de ler o texto inteiro.
Os itens de Cartões e Relatórios foram conferidos em captura; os demais são relato de testador.

## Objetivo
Em 320 px ou mais, nenhuma informação essencial (valor, data, título da tela, descrição do item em revisão) é cortada; o que for truncado tem como ser lido inteiro.

## Fora de escopo
- O valor em destaque das telas (FC2-EX-26).
- Desktop (FC2-EX-32).

## Comportamento atual
Linhas com colunas de largura fixa ou sem `min-width: 0`, títulos em linha única disputando espaço com botões. Ver `src/app/(app)/cartoes/_components/cards-view.tsx` e as telas em `src/app/(app)/lancamentos`, `mais/contas`, `mais/relatorios`, `mais/analise`, `planejar`.

## Comportamento esperado
- Datas e valores nunca truncam: quem cede é a descrição, que quebra em até duas linhas antes de usar reticências.
- Título da tela nunca trunca: em telas estreitas, os botões do topo cedem (menu) ou o título vai para a própria linha.
- Item em revisão na Inbox mostra a descrição inteira (quebra de linha).
- Chip ativo de período fica visível ao abrir (rolado para a vista).
- Sinal e valor não se separam (`white-space: nowrap` no valor).

## Critérios de aceitação
- [x] CA-01: cada item da lista do Problema reproduzido ou descartado, com registro.
- [x] CA-02: em 320, 360 e 412 px, datas, valores e títulos de tela aparecem inteiros nas telas citadas.
- [x] CA-03: descrições longas do seed (as de estresse) ficam legíveis por inteiro em pelo menos um lugar (linha expandida, detalhe ou quebra).
- [x] CA-04: nenhuma rolagem lateral nova.
- [x] CA-05: `npm run lint`, `npm test`, `npx next build` passam.

## Impacto técnico
### Backend
Nenhum.
### Frontend
Telas citadas; se o ajuste couber no `list-row`, pedir ao `ui-design-system` em vez de duplicar.
### Banco de dados
Nenhum.
### Integrações
Nenhuma.
### Segurança
Nenhum.

## Plano de implementação
- [x] Etapa 1: reproduzir em 320, 360 e 412 px.
- [x] Etapa 2: Cartões e Relatórios (conferidos).
- [x] Etapa 3: Lançamentos, Inbox, Contas, Análise, Planejar.

## Estratégia de testes
- [x] Manual: três larguras, com o seed sintético.
- [ ] E2E: opcional, só se o Playwright entrar no projeto.

## Regras de negócio
- RN-01: só tokens `--fc-*` e primitivos de `src/components/fc/` (Constituição, ADR-018); nenhum valor literal de cor, raio, sombra ou duração.
- RN-02: nenhuma mudança de regra financeira, schema ou contrato de API fora do que a task declara.
- RN-03: verificação visual sempre no ambiente sintético (`npm run testers:db` e `npm run testers:dev`, porta 3110), nunca com dados reais em captura versionada.

## Riscos e rollback
Mudanças visuais isoladas; reverter o commit restaura o estado anterior.

## Registro de execução
### Alterações realizadas
Todos os itens do Problema reproduzidos e corrigidos (a captura/seletor: o nome "Alimentação fora › Lanches e café" coube no seletor a 320 px, mas outros nomes "Pai › Filho" eram cortados). Antes e depois medidos por script (`scrollWidth`/`clientWidth`, linhas do texto) no ambiente sintético.
- `ScreenHeader`: título sem `truncate`; os botões descem para a linha de baixo quando não cabem.
- `ListRow`: título e subtítulo em até duas linhas; nova prop `wrap` (sem limite); o `trailing` desce quando o texto ficaria estreito demais.
- `Stat`: valor sem `truncate`; fileiras em `flex flex-wrap`.
- `PeriodNav` (novo): Relatórios e Análise abrem com o chip ativo à vista.
- Contas: "Nova conta" vira ícone abaixo de 400 px; ações em uma linha; nome da conta do sheet "Conferir saldo" saiu do título para o corpo.
- Lançamentos: mês em fonte menor abaixo de 384 px; placeholder "Buscar lançamento"; descrição longa inteira no sheet de edição.
- Inbox: descrição do item inteira. Análise, Planejar, Cartões, Relatórios, chips da captura: sem `truncate` nos textos e valores.

### Arquivos principais
`src/components/shell/screen-header.tsx`, `src/components/fc/list-row.tsx`, `src/components/insights/{index.tsx,period-nav.tsx,txn-row.tsx}`, telas em `src/app/(app)/` e `src/components/planejar/`.

### Decisões
A correção ficou nos componentes compartilhados (cabeçalho, `ListRow`, `Stat`); sem token, cor ou medida de design nova.

### Divergências
`ListRow` é primitivo do `ui-design-system`; alterado aqui de forma aditiva, como a task autorizou.

### Pendências
- Importar (fora das telas da task): a data do histórico de lotes ainda trunca de 320 a 390 px.
- Cartões: os valores de "previsto", "parcelas" e "resta" saem maiores que o total (classes `fc-text-amount` e `fc-text-caption` em conflito); já era assim antes.
- Títulos de outros sheets com nome (ações do cartão, "Aportar em", "Comprar") ainda cortam; o nome inteiro está na lista.

## Validação
- `npm run lint`, `npm run typecheck`: sem erros.
- `npm test`: ver o retorno da execução (297 arquivos e 4071 testes passaram na rodada completa).
- `prettier --check --end-of-line auto` nos arquivos alterados: ok.
- Medição em 320, 360, 390, 412 e 1280 px: sem rolagem lateral; nenhum título de tela truncado; nenhum valor ou data cortado nas telas da task (com os `<details>` abertos na reconferência de Cartões, Análise e Planejar).
- `npx next build`: não executado pelo implementador (ver parecer do QA abaixo).

### QA (2026-12-29): APROVADO
- `npm run lint`, `npm run typecheck`: sem erros. `npm test`: 297 arquivos e 4071 testes (11 e 104 pulados). `npm run guard:data`: 196 testes. Prettier nos alterados: ok. `next build` com o ambiente de testadores: exit 0.
- Teste novo: `ListRow` (SSR, 3 casos) em `src/components/fc/primitives-ssr.test.ts`.
- Medição própria: Chromium em 320, 360, 390, 412 e 1280 px; WebKit em 320 e 390 px. Nas telas da task, nenhum título truncado, nenhum valor ou data cortado ou quebrado, rolagem lateral 0. Reticências só em descrições e subtítulos de Lançamentos (texto inteiro no sheet de edição).
- CA-01 a CA-05 atendidos.
- Ressalvas menores (não bloqueiam): o placeholder antigo cabia em 390 px ou mais ("Descrição, categoria ou conta" caberia em 320); em 390 px, cartões com quatro ações em Contas deixam "Arquivar" sozinho na segunda linha (a grade antiga não cortava rótulo nessa largura).
- Fora do escopo, a registrar: datas do histórico em Importar ainda cortam (320 a 412 px); só o iPhone real confirma PWA instalada, Safari e fonte ampliada do sistema.

## Handoff
Link para o handoff ativo, quando aplicável.

- 2026-12-29 (orquestrador, após o QA): placeholder da busca de Lançamentos passou a "Descrição, categoria ou conta" (cabe em 320 px segundo a medição do QA e devolve a informação que o texto curto tinha perdido).
