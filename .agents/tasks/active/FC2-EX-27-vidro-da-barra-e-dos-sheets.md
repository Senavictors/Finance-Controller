---
id: FC2-EX-27
title: Legibilidade do vidro da barra de abas e dos sheets, e rolagem de fundo
status: active
type: bug
owner: ui-design-system
depends_on: []
created_at: 2026-12-29
updated_at: 2026-12-29
affected_modules: [components-fc, styles, app-shell]
related_use_cases: []
related_adrs: [ADR-017, ADR-018]
---

# FC2-EX-27 — Legibilidade do vidro da barra de abas e dos sheets, e rolagem de fundo

## Contexto
Achado da rodada de testadores com persona de 2026-12-29 (ambiente sintético da FC2-EX-25, ver `docs/ui/testadores.md`). As capturas ficam fora do Git, em `web-agent-testers/runs/<persona>/` na máquina do dono; aqui entram só descrições de layout e comportamento. Achados de agente não são determinísticos: a primeira etapa de toda task é reproduzir.

## Problema
Três relatos ligados ao vidro e aos sheets, todos em celular:
1. Barra de abas: o conteúdo que rola por trás se mistura com os rótulos das abas (conferido em captura de WebKit, 320 px).
2. Sheets (captura, categoria, edição, recorrência): o texto da tela de trás aparece sob os campos (conferido em captura de WebKit; relatado por dois testadores).
3. Ao rolar além do fim de um sheet alto, a página de trás rola junto (relatado por um testador, com rolagem simulada).

Ressalva importante: nas capturas de Chromium da mesma rodada a barra de abas aparece legível, e `--fc-glass-sheet` tem alfa 0,92 em `src/styles/tokens.css`. É provável que parte do efeito seja o `backdrop-filter` não desenhado pelo WebKit de teste no Windows, ou captura no meio da animação de entrada. **Não corrigir antes de reproduzir em um iPhone real.**

## Objetivo
Saber o que é real e, para o que for, garantir que rótulos da barra e campos dos sheets sejam legíveis com qualquer conteúdo atrás, com e sem suporte a `backdrop-filter`.

## Fora de escopo
- Redesenhar a barra de abas ou os sheets.
- Contraste de tokens de texto (FC2-F6-04).

## Comportamento atual
- `--fc-glass-bar: rgba(14, 18, 32, 0.72)` e `--fc-glass-sheet: rgba(16, 21, 38, 0.92)` em `src/styles/tokens.css`.
- `src/components/fc/sheet.tsx` e a barra de abas do shell.

## Comportamento esperado
- Com `backdrop-filter` disponível: como hoje, se o iPhone real mostrar legibilidade suficiente.
- Sem `backdrop-filter` (ou enquanto ele não pinta): fundo mais opaco por `@supports not (backdrop-filter: blur(1px))`, usando tokens.
- Sheet aberto trava a rolagem do fundo (`overscroll-behavior: contain` no corpo do sheet e bloqueio de rolagem do documento).

## Critérios de aceitação
- [ ] CA-01: registro, na task, do que foi visto em iPhone real (Safari e PWA instalado) para os itens 1 e 2: reproduz ou não.
- [ ] CA-02: se reproduzir, rótulos da barra e campos do sheet atingem 4,5:1 sobre o pior fundo (medido); mudança de token registrada como emenda ao ADR-018.
- [ ] CA-03: com `backdrop-filter` desligado, barra e sheets continuam legíveis.
- [ ] CA-04: com um sheet alto aberto, rolar além do fim não move a página de trás (Chromium e WebKit).
- [ ] CA-05: `npm run lint`, `npm test`, `npx next build` passam.

## Impacto técnico
### Backend
Nenhum.
### Frontend
`src/styles/tokens.css` (só se o CA-01 confirmar), `src/components/fc/fc.css`, `src/components/fc/sheet.tsx`, barra de abas.
### Banco de dados
Nenhum.
### Integrações
Nenhuma.
### Segurança
Nenhum.

## Plano de implementação
- [ ] Etapa 1: conferência em iPhone real (depende do dono).
- [ ] Etapa 2: fallback sem `backdrop-filter` e trava de rolagem.
- [ ] Etapa 3: ajuste de token só se a Etapa 1 pedir, com emenda ao ADR-018.

## Estratégia de testes
- [ ] Unitários: teste de SSR do sheet com os atributos/classes da trava.
- [ ] Manual: iPhone real; Chromium e WebKit com e sem `backdrop-filter`.

## Regras de negócio
- RN-01: só tokens `--fc-*` e primitivos de `src/components/fc/` (Constituição, ADR-018); nenhum valor literal de cor, raio, sombra ou duração.
- RN-02: nenhuma mudança de regra financeira, schema ou contrato de API fora do que a task declara.
- RN-03: verificação visual sempre no ambiente sintético (`npm run testers:db` e `npm run testers:dev`, porta 3110), nunca com dados reais em captura versionada.

## Riscos e rollback
Mudanças visuais isoladas; reverter o commit restaura o estado anterior.

## Registro de execução
### Diagnóstico (2026-12-29, ambiente sintético, Chromium e WebKit do Playwright no Windows, 320 e 390 px)
- Em repouso, barra e sheets (captura, edição de lançamento, edição de recorrência) têm o fundo dos tokens (`rgba(14,18,32,.72)` e `rgba(16,21,38,.92)`), `opacity` efetiva 1, `transform` neutro, nenhum ancestral que isole o desfoque, `backdrop-filter` declarado (30px e 40px). Nenhum defeito de classe, token ou estado preso.
- O WebKit de teste declara suporte a `backdrop-filter` e não desenha (painel com blur sobre listras deixa as listras nítidas; no Chromium viram cinza). Relatos 1 e 2 vistos só nesse motor: artefato do motor de teste quanto ao desfoque. O que aparece no iPhone real continua em aberto (CA-01).
- Sheet sem desfoque: o texto de trás mede 1,08:1 contra o fundo do sheet (os 8% do alfa 0,92), visível mas fraco; o pior caso calculado de `--fc-text-3` é 4,86:1.
- Barra sem desfoque: com texto claro atrás, `--fc-text-3` (aba inativa) cai a 3,10:1 e `--fc-text-2` a 3,81:1. Só importa se o aparelho não desenhar o desfoque.
- Relato 3 não reproduzido: o Base UI Dialog modal já trava o documento (`overflow: hidden` no `body`) e o corpo do sheet já tem `overscroll-contain`. `window.scrollY` não mudou com roda (dois motores) nem com toque (Chromium, com controle positivo: sem sheet a página rolou 600 para 785); a posição se mantém ao fechar. `window.scrollBy` por script move a página mesmo travada: hipótese para a "rolagem simulada" do relato, não confirmada.

### Alterações realizadas
- Nenhuma mudança em componente, CSS ou token: o diagnóstico não confirmou defeito.
- Guardas de regressão para a trava de rolagem e o fallback sem `backdrop-filter`.
- Duas notas na seção Sheet de `docs/ui/componentes.md`.

### Arquivos principais
- `src/components/fc/glass-legibility.test.ts` (novo)
- `docs/ui/componentes.md`

### Decisões
- Sem detecção por user agent para motor que declara `backdrop-filter` e não desenha: não há forma confiável.
- Tokens não alterados. Se o CA-01 reproduzir o problema da barra sem desfoque, proposta para o CA-02 (emenda ao ADR-018): `--fc-glass-bar` de 0,72 para 0,90, alfa mínimo que leva `--fc-text-3` a 4,5:1 sobre fundo `--fc-text`. `--fc-glass-sheet` já passa.

### Divergências
- O "Comportamento esperado" pedia a trava de rolagem; ela já existia.

### Pendências
- CA-01 (iPhone real, Safari e PWA) e, por consequência, CA-02: pendentes do dono.
- CA-04 no iOS real: toque não é automatizável no WebKit de teste; conferir no aparelho, também com o teclado aberto.
- Salto de layout com barra de rolagem clássica no desktop não medido (navegador sem barra visível).

## Validação
- `npm run lint`: sem apontamentos. `npm run typecheck`: sem erros.
- `npm test`: 293 arquivos passaram, 11 pulados; 4018 testes passaram, 104 pulados.
- `npx prettier --check --end-of-line auto` nos arquivos alterados: ok.
- `npx next build`: não rodado (fica com o QA).
- CA-03: a regra do `@supports not`, aplicada à força no navegador, deixa barra e sheet em `rgb(14,20,36)` opaco nos dois motores. Motor que declara suporte e não desenha não é coberto (sheet segue acima de 4,5:1; barra não).
- CA-04: atendido em Chromium (roda e toque) e WebKit (roda).

## Handoff
Link para o handoff ativo, quando aplicável.
