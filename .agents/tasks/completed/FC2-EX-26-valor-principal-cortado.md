---
id: FC2-EX-26
title: Valor principal cortado em telas estreitas
status: completed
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
- [x] CA-01: em 320, 360, 390 e 430 px, o valor em destaque de Hoje, Relatórios, Análise e Contas aparece inteiro com `-R$ 9.999,99`, `+R$ 999.999,99` e `-R$ 999.999.999,99`.
- [x] CA-02: em 390 px, com valor de até cinco dígitos, o tamanho atual do número não diminui.
- [x] CA-03: com privacidade ligada, o valor oculto continua alinhado e sem salto de layout.
- [x] CA-04: teste automatizado da regra de ajuste (função pura ou teste de SSR do primitivo).
- [x] CA-05: `npm run lint`, `npm test`, `npx next build` passam.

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
- [x] Etapa 1: reproduzir nas quatro telas em 320 e 360 px.
- [x] Etapa 2: mecanismo de ajuste no design system, com teste.
- [x] Etapa 3: aplicar nas quatro telas e conferir nas quatro larguras.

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
- Reproduzido no ambiente sintético (Chromium, 320 px): Análise e Contas cortavam o número na borda.
- `AmountText size="hero"` passa a ajustar a fonte à largura do contêiner. As quatro telas já usavam esse tamanho, então não mudaram; Cartões e Recorrências herdam o ajuste.
- Regra: `clamp(--fc-hero-size-min, 100cqi / em, --fc-hero-size-max)`, com `em` estimado por função pura sobre o texto exibido. Abaixo do piso, quebra de linha, sem corte.
- Caixa com altura fixa de 54 px; oculto, o tamanho vem da máscara (não revela a grandeza do valor).

### Arquivos principais
- `src/components/fc/amount-text.tsx`, `lib/amount-fit.ts`, `lib/amount-fit.test.ts`, `fc.css`, `glass-card.tsx` (atributo `data-padding`)
- `src/styles/tokens.css`, `docs/ui/componentes.md`

### Decisões
- Descartado: degraus de tamanho por número de caracteres (dependem da largura de cada tela e card).
- **Emenda proposta ao ADR-018:** tokens novos `--fc-hero-size-max` (54px, igual a `--fc-text-hero`) e `--fc-hero-size-min` (20px). Nenhum token existente mudou.
- O número usa o respiro direito do card (`--fc-hero-bleed`, igual ao padding: 24 px no `lg`, 16 px no `md`) só quando isso o mantém em 54 px (ex.: `+R$ 9.999,99` em 390 px, que antes aparecia inteiro); encolhido, fica dentro do padding.
- QA (2026-12-29): o respiro era 16/8 px e encolhia valores que já cabiam a 390 px (`+R$ 9.999,99` no `lg`, 49 px; `R$ 99.999,99` no `md`, 51,5 px). Corrigido em `fc.css`, com teste que lê o respiro do CSS.

### Divergências
- CA-02, lido como "o que já cabia em 54 px a 390 px continua em 54 px": valores que antes passavam da borda do card (ex.: `-R$ 99.999,99`) encolhem (CA-01 prevalece).

### Pendências
- Conferir em iPhone real: a largura dos dígitos da SF Pro Rounded não foi medida (só Geist, no Windows). Encolhido, há folga de cerca de 5% ou mais até a borda; em 54 px a folga pode ser menor que 1% (`+R$ 9.999,99` a 390 px, igual ao estilo anterior) e é de cerca de 3% para `-R$ 9.999,99`. Se cortar no aparelho, medir o texto em tempo de execução ou recalibrar `lib/amount-fit.ts`.
- Sem suporte a `cqi` (iOS anterior ao 16), o número fica em 54 px e, se não couber, agora quebra a linha (antes era cortado), podendo quebrar no meio do número.

## Validação
Comandos e resultados (2026-12-29).
- `npm run lint` e `npm run typecheck`: sem erros.
- `npm test`: 291 arquivos passaram, 11 pulados; 3999 testes passaram, 104 pulados.
- `npx prettier --check --end-of-line auto` nos arquivos alterados: ok.
- `npx next build`: não executado (fica com o QA).
- Visual, Chromium e WebKit, quatro telas em 320, 360, 390 e 430 px: valor inteiro e em uma linha, com os valores da base e com os três do CA-01 (injetados no DOM da tela real, com o mesmo cálculo de `em`). Ocultar valores: máscara em 54 px, sem deslocar o conteúdo abaixo.
- Cartões e Recorrências (320 e 390 px, Chromium) conferidos com os valores da base: inteiros.

QA (2026-12-29), depois da correção do respiro.
- `npm run lint`, `npm run typecheck`, `npm run guard:data` e prettier (`--end-of-line auto`): ok.
- `npm test`: 291 arquivos passaram, 11 pulados; 4001 testes passaram, 104 pulados.
- `next build` com o ambiente de testadores: ok.
- Playwright Chromium e WebKit: quatro telas em 320, 360, 390, 430 e 1280 px, seis valores injetados (120 casos por motor), nenhum corte, quebra ou rolagem lateral; nenhum valor que cabia em 54 px a 390 px encolheu. Privacidade nas quatro telas, Cartões e Recorrências (320 e 390 px): mesma posição do conteúdo abaixo e tamanho recalculado ao revelar. O WebKit do Windows não renderiza o negrito, então não substitui o iPhone.

## Handoff
Link para o handoff ativo, quando aplicável.
