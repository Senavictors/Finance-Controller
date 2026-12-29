---
id: FC2-EX-26
title: Valor principal cortado em telas estreitas
status: backlog
type: bug
owner: ui-design-system
depends_on: []
created_at: 2026-12-29
updated_at: 2026-12-29
affected_modules: [components-fc, hoje, relatorios, analise, contas]
related_use_cases: []
related_adrs: [ADR-017, ADR-018]
---

# FC2-EX-26 — Valor principal cortado em telas estreitas

## Contexto
Achado da rodada de testadores com persona de 2026-12-29 (ambiente sintético da FC2-EX-25, ver `docs/ui/testadores.md`). As capturas ficam fora do Git, em `web-agent-testers/runs/<persona>/` na máquina do dono; aqui entram só descrições de layout e comportamento. Achados de agente não são determinísticos: a primeira etapa de toda task é reproduzir.

## Problema
O número em destaque das telas não cabe em larguras de 320 a 360 px e é cortado na borda do card, sem reticências e sem redução de tamanho. Conferido em captura: em Hoje (320 px, WebKit) um valor negativo de quatro dígitos perde o último centavo; em Relatórios (360 px, Chromium) um resultado de seis dígitos perde os três últimos. Relatado também em Análise e no total "Em caixa" de Contas (este já passa da borda com seis dígitos em 412 px).

## Objetivo
O valor em destaque aparece sempre inteiro, de 320 px para cima, com até 9 dígitos antes da vírgula e sinal.

## Fora de escopo
- Valores em linhas de lista (FC2-EX-29).
- Mudar a hierarquia visual das telas.

## Comportamento atual
- `src/app/(app)/hoje/_components/hero.tsx` e os equivalentes de Relatórios, Análise e Contas usam tamanho de fonte fixo para o valor.
- `src/components/fc/amount-text.tsx` é o primitivo de valores.

## Comportamento esperado
Um único mecanismo no design system (no `amount-text` ou em um primitivo novo de valor em destaque) que ajusta o tamanho ao espaço disponível (por exemplo `clamp()` com unidades de contêiner, ou degraus de tamanho por número de caracteres), com piso legível; abaixo do piso, quebra controlada, nunca corte. As quatro telas passam a usá-lo.

## Critérios de aceitação
- [ ] CA-01: em 320, 360, 390 e 430 px, o valor em destaque de Hoje, Relatórios, Análise e Contas aparece inteiro com `-R$ 9.999,99`, `+R$ 999.999,99` e `-R$ 999.999.999,99`.
- [ ] CA-02: em 390 px, com valor de até cinco dígitos, o tamanho atual do número não diminui.
- [ ] CA-03: com privacidade ligada, o valor oculto continua alinhado e sem salto de layout.
- [ ] CA-04: teste automatizado da regra de ajuste (função pura ou teste de SSR do primitivo).
- [ ] CA-05: `npm run lint`, `npm test`, `npx next build` passam.

## Impacto técnico
### Backend
Nenhum.
### Frontend
`src/components/fc/amount-text.tsx` (ou primitivo novo), `fc.css`, e os quatro pontos de uso.
### Banco de dados
Nenhum.
### Integrações
Nenhuma.
### Segurança
Nenhum.

## Plano de implementação
- [ ] Etapa 1: reproduzir nas quatro telas em 320 e 360 px.
- [ ] Etapa 2: mecanismo de ajuste no design system, com teste.
- [ ] Etapa 3: aplicar nas quatro telas e conferir nas quatro larguras.

## Estratégia de testes
- [ ] Unitários: regra de ajuste por comprimento/largura.
- [ ] Manual: quatro telas, quatro larguras, três valores, privacidade ligada e desligada.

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
