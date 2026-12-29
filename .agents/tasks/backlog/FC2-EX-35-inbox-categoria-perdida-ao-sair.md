---
id: FC2-EX-35
title: Inbox perde a categoria escolhida se a página for recarregada na janela de Desfazer
status: backlog
type: bug
owner: telas-produto
depends_on: []
created_at: 2026-12-29
updated_at: 2026-12-29
affected_modules: [inbox, review]
related_use_cases: []
related_adrs: [ADR-025]
---

# FC2-EX-35 — Inbox perde a categoria escolhida ao sair na janela de Desfazer

## Contexto
Achado do `qa-revisor` na revisão da FC2-EX-31 (2026-12-29). É anterior àquela task.

## Problema
Na Inbox, a revisão de um item só é enviada ao servidor depois da janela de Desfazer (`UNDO_WINDOW_MS`, 10 s). Se a pessoa recarrega a página ou navega por URL dentro desses 10 s, a categoria escolhida se perde e o item continua na fila. O envio no `pagehide` (`src/app/(app)/lancamentos/inbox/inbox-stack.tsx`) não garante a entrega. Observado com navegação automatizada (Playwright); ainda não confirmado à mão. Fechar o app instalado no iPhone logo depois de revisar é o caso provável no uso real.

## Objetivo
Uma revisão feita na Inbox nunca se perde por sair da tela: ou é enviada, ou continua visivelmente pendente ao voltar.

## Fora de escopo
Mudar a janela de Desfazer ou a regra de revisão.

## Comportamento esperado
Opções a avaliar na Etapa 1 (registrar a escolhida na task): enviar na hora e fazer do Desfazer uma reversão no servidor; ou `fetch` com `keepalive`/`sendBeacon` no `pagehide` e no `visibilitychange`, com teste; ou guardar a fila pendente localmente e reenviar ao voltar. Navegação interna do app (trocar de aba) também precisa escoar a fila.

## Critérios de aceitação
- [ ] CA-01: reprodução registrada (à mão e por script) com recarga, navegação por URL e troca de aba dentro da janela.
- [ ] CA-02: nos três casos, ao voltar à Inbox o item está revisado com a categoria escolhida (GET do lançamento confirma).
- [ ] CA-03: Desfazer continua funcionando dentro da janela.
- [ ] CA-04: "sempre usar neste estabelecimento" não se perde nos mesmos casos.
- [ ] CA-05: `docs/ui/inbox.md` corrigido (diz 6 s; o código usa 10 s).
- [ ] CA-06: `npm run lint`, `npm test`, `npx next build` passam.

## Regras de negócio
- RN-01: a UI só chama use-cases (ADR-025); se for preciso um use-case de reversão, é trabalho conjunto com `dominio-financeiro`/`api-servidor`.

## Impacto técnico
### Frontend
`src/app/(app)/lancamentos/inbox/**`.
### Backend
Possível use-case de desfazer revisão, conforme a opção escolhida.
### Banco de dados
Nenhum previsto.

## Estratégia de testes
- [ ] Unitários: fila de envio e escoamento.
- [ ] Manual: ambiente sintético (`docs/ui/testadores.md`) e iPhone (fechar o app instalado após revisar).

## Riscos e rollback
Enviar na hora muda o momento da escrita; reverter o commit restaura o comportamento atual.

## Registro de execução
### Alterações realizadas
### Arquivos principais
### Decisões
### Divergências
### Pendências

## Validação
Comandos e resultados.
