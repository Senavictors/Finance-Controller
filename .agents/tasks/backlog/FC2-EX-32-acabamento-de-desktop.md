---
id: FC2-EX-32
title: Desktop: colunas consistentes, seletor de cartões e item ativo de Mais
status: backlog
type: chore
owner: telas-produto
depends_on: [FC2-EX-29]
created_at: 2026-12-29
updated_at: 2026-12-29
affected_modules: [app-shell, lancamentos, importar, cartoes, mais, hoje]
related_use_cases: []
related_adrs: [ADR-017, ADR-018]
---

# FC2-EX-32 — Desktop: colunas consistentes, seletor de cartões e item ativo de Mais

## Contexto
Achado da rodada de testadores com persona de 2026-12-29 (ambiente sintético da FC2-EX-25, ver `docs/ui/testadores.md`). As capturas ficam fora do Git, em `web-agent-testers/runs/<persona>/` na máquina do dono; aqui entram só descrições de layout e comportamento. Achados de agente não são determinísticos: a primeira etapa de toda task é reproduzir.

## Problema
Em 1280 x 720 (Chromium), nada grave, mas falta acabamento:
1. A coluna de conteúdo tem larguras diferentes entre telas: Lançamentos e Inbox, e Importar, ficam bem mais estreitas que Hoje, Planejar, Cartões, Mais e Contas, enquanto o título e os botões do topo ficam alinhados à largura total, longe do conteúdo.
2. O seletor de cartões corta o nome do cartão com reticências tendo cerca de 700 px livres ao lado.
3. Em Mais e subtelas, a barra lateral fica sem item ativo.
4. Em Hoje, a fileira "Vence em breve" corta o terceiro card na borda sem indicar que rola.
5. Menores: linhas de Mais com rótulo e seta muito afastados; rosca da Análise pequena com vazio abaixo; sheets com formato de celular (presos ao rodapé, com alça).
Relatos de um testador; larguras acima de 1280 px não foram testadas.

## Objetivo
Em desktop, as telas compartilham a mesma grade, e o que cabe por inteiro não é truncado.

## Fora de escopo
- Redesenho para desktop (o app é pensado primeiro para celular).
- Sheets como diálogos centrados: decidir com o dono antes; se quiser, vira task própria.

## Comportamento atual
Cada tela define a própria largura máxima de conteúdo; o cabeçalho usa a largura do shell.

## Comportamento esperado
- Uma regra de largura de conteúdo no shell, usada por todas as telas; telas de coluna única estreita alinham o cabeçalho à mesma coluna.
- Seletor de cartões cresce até caber o nome.
- Barra lateral marca "Mais" como ativo em `/mais/**`.
- "Vence em breve" com indicação de rolagem (degradê na borda ou botões).

## Critérios de aceitação
- [ ] CA-01: em 1280, 1440 e 1920 px, título e conteúdo ficam alinhados na mesma coluna em todas as telas principais.
- [ ] CA-02: o nome mais longo de cartão do seed aparece inteiro no seletor em 1280 px.
- [ ] CA-03: `/mais`, `/mais/contas`, `/mais/relatorios`, `/mais/analise` e `/mais/importar` mostram o item ativo na barra lateral, com `aria-current`.
- [ ] CA-04: nenhuma mudança visível em 390 px.
- [ ] CA-05: `npm run lint`, `npm test`, `npx next build` passam.

## Impacto técnico
### Backend
Nenhum.
### Frontend
Shell de navegação e layout de `src/app/(app)`, telas citadas.
### Banco de dados
Nenhum.
### Integrações
Nenhuma.
### Segurança
Nenhum.

## Plano de implementação
- [ ] Etapa 1: reproduzir em três larguras.
- [ ] Etapa 2: regra única de largura e item ativo.
- [ ] Etapa 3: seletor de cartões e "Vence em breve".

## Estratégia de testes
- [ ] Unitários: regra de item ativo por rota.
- [ ] Manual: três larguras de desktop e 390 px.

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
