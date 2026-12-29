---
id: FC2-EX-28
title: Foco de teclado visível e caixas de seleção com alvo mínimo
status: backlog
type: bug
owner: ui-design-system
depends_on: [FC2-EX-27]
created_at: 2026-12-29
updated_at: 2026-12-29
affected_modules: [components-fc, styles]
related_use_cases: []
related_adrs: [ADR-017, ADR-018]
---

# FC2-EX-28 — Foco de teclado visível e caixas de seleção com alvo mínimo

## Contexto
Achado da rodada de testadores com persona de 2026-12-29 (ambiente sintético da FC2-EX-25, ver `docs/ui/testadores.md`). As capturas ficam fora do Git, em `web-agent-testers/runs/<persona>/` na máquina do dono; aqui entram só descrições de layout e comportamento. Achados de agente não são determinísticos: a primeira etapa de toda task é reproduzir.

## Problema
1. Navegando só pelo teclado em desktop (WebKit, modo escuro), quase nenhum botão mostra onde está o foco: botão de entrar, ícones do topo, botão de novo lançamento, chips, linhas de lista, botões dos sheets, interruptores. Só campos de texto, select e data mostram uma borda de 1 px. Relatado por um testador e medido pela ferramenta; ainda não reproduzido em Chrome ou Edge.
2. Caixas de seleção medem 20 x 20 px em três lugares (Inbox "sempre usar neste estabelecimento", Antecipar parcelas, "Confirmar automaticamente" da recorrência), abaixo de `--fc-touch-min`. O rótulo pode estar ampliando a área de toque; não foi verificado.
3. O botão de novo lançamento é o último na ordem do Tab, depois de todas as linhas da lista (relatado como provável).

Observação: o relato "links fora da ordem do Tab" é o padrão do Safari e não entra aqui, a menos que se repita em Chrome.

## Objetivo
Todo controle interativo dos primitivos mostra foco visível ao teclado, e toda caixa de seleção tem área de toque de pelo menos 44 x 44 px.

## Fora de escopo
- Leitor de tela e demais itens da FC2-F6-04 (esta task entrega parte do CA-07 de lá; registrar lá ao concluir).

## Comportamento atual
- `src/app/globals.css` aplica `outline-ring/50` na base; os primitivos em `src/components/fc/` têm poucos estilos `:focus-visible`.

## Comportamento esperado
- Um anel de foco único, por token (`--fc-focus-ring` ou equivalente; token novo pede emenda ao ADR-018), aplicado via `:focus-visible` em `button`, `icon-button`, `chip`, `segmented`, `list-row` interativo, interruptores e caixas de seleção, com contraste de 3:1 contra o fundo.
- Caixa de seleção: visual pode continuar 20 px, com área clicável de 44 px (rótulo associado ou pseudo-elemento).
- Botão de novo lançamento alcançável cedo na ordem do Tab em desktop (ordem do DOM coerente com a barra lateral).

## Critérios de aceitação
- [ ] CA-01: reprodução registrada em Chrome ou Edge e em WebKit.
- [ ] CA-02: em Hoje, Lançamentos, captura, edição, Cartões e Mais, cada parada do Tab mostra anel visível (3:1), em Chromium e WebKit.
- [ ] CA-03: o anel não aparece em clique ou toque (`:focus-visible`).
- [ ] CA-04: as três caixas de seleção têm área de toque de 44 x 44 px ou mais (medido).
- [ ] CA-05: em desktop, o botão de novo lançamento vem na ordem do Tab junto da navegação, antes do conteúdo da lista.
- [ ] CA-06: `npm run lint`, `npm test`, `npx next build` passam.

## Impacto técnico
### Backend
Nenhum.
### Frontend
`src/components/fc/fc.css`, primitivos citados, `src/styles/tokens.css` (token do anel), shell de navegação.
### Banco de dados
Nenhum.
### Integrações
Nenhuma.
### Segurança
Nenhum.

## Plano de implementação
- [ ] Etapa 1: reproduzir e listar os controles sem anel.
- [ ] Etapa 2: token e regra `:focus-visible` nos primitivos.
- [ ] Etapa 3: área de toque das caixas de seleção e ordem do Tab.

## Estratégia de testes
- [ ] Unitários: teste de SSR dos primitivos com a classe/atributo do anel.
- [ ] Manual: percurso por Tab nas seis telas, em dois motores.

## Regras de negócio
- RN-01: só tokens `--fc-*` e primitivos de `src/components/fc/` (Constituição, ADR-018); nenhum valor literal de cor, raio, sombra ou duração.
- RN-02: nenhuma mudança de regra financeira, schema ou contrato de API fora do que a task declara.
- RN-03: verificação visual sempre no ambiente sintético (`npm run testers:db` e `npm run testers:dev`, porta 3110), nunca com dados reais em captura versionada.

## Riscos e rollback
Mudanças visuais isoladas; reverter o commit restaura o estado anterior.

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
