---
id: FC2-EX-31
title: Captura: Salvar sempre alcançável e busca na lista de categorias
status: completed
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
- [x] CA-01: em 320 x 568, com todos os chips visíveis, Salvar aparece sem rolar; com teclado aberto em iPhone real, continua visível.
- [x] CA-02: digitar três letras no seletor reduz a lista às categorias que casam, ignorando acentos.
- [x] CA-03: o mesmo seletor com busca serve à captura e à Inbox.
- [x] CA-04: teste da função de filtro.
- [x] CA-05: `npm run lint`, `npm test`, `npx next build` passam.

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
- [x] Etapa 1: reproduzir em 320 px.
- [x] Etapa 2: rodapé fixo do sheet.
- [x] Etapa 3: busca de categoria.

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
- Reproduzido em 320 x 568 (estabelecimento recente, cartão, tag): Salvar em 583–627 px numa tela de 568, 75 px de rolagem.
- `Sheet` ganhou duas props aditivas, `footer` e `avoidKeyboard` (hook `useKeyboardInset`, sobre `visualViewport`).
- Captura: Salvar e "Salvar e outro" no rodapé fixo; aviso de falha rola para a vista; sheet `tall` no seletor de categoria.
- `CategoryPicker` com busca, usado pela captura (lista, com Recentes) e pela Inbox (chips).

### Arquivos principais
- `src/components/category-picker/` (componente, filtro e teste)
- `src/components/fc/sheet.tsx`, `src/components/fc/motion/use-keyboard-inset.ts` (e teste)
- `src/components/capture/capture-sheet.tsx`, `capture-pickers.tsx`
- `src/app/(app)/lancamentos/inbox/inbox-stack.tsx`, `page.tsx`

### Decisões
- Busca por palavras sobre "Pai Filho": o nome do pai traz os filhos; o filho que casa traz o pai.
- Inbox mantém chips (compactos); em lista, a rolagem sem busca passaria de cerca de 1.650 px para a da captura.
- Recentes vêm de `memory.recent`, já no cliente; a Inbox não tem esse dado e ficou sem.
- Estilo do teclado em utilitários no `sheet.tsx`, não em `fc.css`: o `next dev` da porta 3110 não recompilou a regra nova do `fc.css`.

### Divergências
- Os `<select>` nativos de categoria (edição de lançamento, linha do orçamento, recorrência) não foram trocados: exigiriam um seletor dentro de formulário.
- Confirmação após salvar: já existe (toast no topo, 10 s por ter Desfazer). Sem mudança de código.

### Pendências
- iPhone real com teclado (CA-01).
- `npx next build` (QA).

## Validação
- `npm run typecheck`, `npm run lint`, `npm test` e `prettier --check --end-of-line auto` nos arquivos alterados: sem erro.
- Playwright Chromium e WebKit, base sintética: Salvar visível sem rolar em 320 x 568, 360 x 780, 390 x 844, 1280 x 720 e 320 x 300; com `visualViewport` simulado (teclado de 260 px em 320 x 568), Salvar em 252–296 de 308 visíveis.
- Busca "ali", "SAÚ" e "saude": 6 linhas, sem rolagem em 320 x 568 (antes: 3.802 px na captura e 1.665 px na Inbox).

### Revisão QA (2026-12-29): APROVADO
- `lint`, `typecheck`, `guard:data` (196), `npm test` (4071 passaram, 104 pulados), prettier nos arquivos alterados e `next build` (ambiente de testadores): sem erro.
- Chromium e WebKit, 320 x 568, 360 x 780, 390 x 844 e 1280 x 720: Salvar inteiro na tela, conteúdo rolável termina acima do rodapé, inclusive com aviso de valor, teto e falha da API; categoria escolhida por busca conferida por GET no lançamento (captura) e na Inbox.
- Sheet sem `footer`: estilo computado igual com e sem as classes novas; Escape, trava de foco, arrasto e confirmação de descarte sem mudança.
- Defeito corrigido na revisão: iPhone deitado com teclado (cerca de 160 px visíveis) o rodapé fixo cobria o campo de texto. Abaixo de 280 px visíveis o rodapé rola com o conteúdo.
- CSS do `next dev` (porta 3110) conferido: regra temporária em `fc.css` servida em cerca de 5 s e removida.
- CA-01 aceito com pendência: teclado só com `visualViewport` simulado; conferir em iPhone real (retrato e deitado, Safari e PWA, área segura, rolagem da área visível).

Link para o handoff ativo, quando aplicável.
