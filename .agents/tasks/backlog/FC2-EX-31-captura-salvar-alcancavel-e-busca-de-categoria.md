---
id: FC2-EX-31
title: Captura: Salvar sempre alcançável e busca na lista de categorias
status: backlog
type: feature
owner: telas-produto
depends_on: [FC2-EX-30]
created_at: 2026-12-29
updated_at: 2026-12-29
affected_modules: [capture, lancamentos, inbox]
related_use_cases: []
related_adrs: [ADR-017, ADR-018]
---

# FC2-EX-31 — Captura: Salvar sempre alcançável e busca na lista de categorias

## Contexto
Achado da rodada de testadores com persona de 2026-12-29 (ambiente sintético da FC2-EX-25, ver `docs/ui/testadores.md`). As capturas ficam fora do Git, em `web-agent-testers/runs/<persona>/` na máquina do dono; aqui entram só descrições de layout e comportamento. Achados de agente não são determinísticos: a primeira etapa de toda task é reproduzir.

## Problema
1. No sheet de captura em 320 px, depois que os chips aparecem o botão Salvar fica abaixo da dobra (75 px de rolagem dentro do sheet). O teclado virtual não foi simulado e deve piorar.
2. A lista de categorias não tem busca: são 3.802 px de rolagem na captura e 1.665 px na Inbox.
3. Depois de salvar pelo teclado em desktop, um testador não viu confirmação na tela (pode ter sumido antes da captura; incerto).
Relatos de testador, não conferidos pelo orquestrador.

## Objetivo
Registrar um lançamento em tela pequena sem rolar para achar o Salvar, e escolher categoria digitando.

## Fora de escopo
- Mudar o parser de captura ou a categorização.
- Erros de formulário (FC2-EX-30).

## Comportamento atual
Sheet de captura com o botão no fim do conteúdo rolável; seletor de categoria como lista completa.

## Comportamento esperado
- Salvar fixo no rodapé do sheet, acima do teclado (`visualViewport`) e da área segura.
- Campo de busca no topo do seletor de categoria, filtrando por nome sem acento e sem diferenciar maiúsculas; categorias recentes primeiro.
- Confirmação visível após salvar por tempo suficiente (ver duração do toast na FC2-F6-04).

## Critérios de aceitação
- [ ] CA-01: em 320 x 568, com todos os chips visíveis, Salvar aparece sem rolar; com teclado aberto em iPhone real, continua visível.
- [ ] CA-02: digitar três letras no seletor reduz a lista às categorias que casam, ignorando acentos.
- [ ] CA-03: o mesmo seletor com busca serve à captura e à Inbox.
- [ ] CA-04: teste da função de filtro.
- [ ] CA-05: `npm run lint`, `npm test`, `npx next build` passam.

## Impacto técnico
### Backend
Nenhum.
### Frontend
Sheet de captura, seletor de categoria (um componente só para captura e Inbox).
### Banco de dados
Nenhum.
### Integrações
Nenhuma.
### Segurança
Nenhum.

## Plano de implementação
- [ ] Etapa 1: reproduzir em 320 px.
- [ ] Etapa 2: rodapé fixo do sheet.
- [ ] Etapa 3: busca de categoria.

## Estratégia de testes
- [ ] Unitários: filtro de categorias.
- [ ] Manual: 320 px e iPhone real com teclado.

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
