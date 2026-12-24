---
name: worktree-base-e-crlf
description: Worktrees de subagentes nascem em commit antigo, o isolamento falha de forma intermitente e outro agente não escreve no worktree alheio; CRLF quebra format:check
metadata:
  type: feedback
---

Worktrees criados via `isolation: worktree` partem de `5cfb2c9` (último commit do remoto), não do HEAD da branch em que o orquestrador está. Todo briefing de implementador em worktree deve mandar rodar `git merge --ff-only <branch do orquestrador>` (antes commite a abertura da task nessa branch) e confirmar que a task existe em `.agents/tasks/active/`.

**Why:** na F0 onda 1 o worktree não tinha AGENTS.md 2.0 nem a task; o agente só percebeu por acaso.

**How to apply:** incluir a instrução no topo de todo briefing com worktree; o worktree também não tem `node_modules` (rodar `npm ci`, que demora) nem `.env`.

Lançar 3 agentes com isolamento na mesma mensagem falhou ("git identity could not be verified") e deixou worktrees vazios travados; lançando um por vez funcionou, com uma nova tentativa quando recusou (2026-12-23). Não contornar a recusa: tentar de novo ou serializar.

Um agente sem isolamento não consegue escrever no worktree de outro agente (o hook bloqueia): QA e correções acontecem no worktree do orquestrador depois do cherry-pick, ou num worktree isolado novo. O QA pode deixar testes no scratchpad; copie-os para a branch.

Subagentes trocam a linha `Co-Authored-By` pela do próprio modelo: conferir os trailers ao integrar.

Checkout Windows tem `core.autocrlf=true`; `npm run format:check` (Prettier `endOfLine: lf`) pode falhar localmente por CRLF. Use `npx prettier --check --end-of-line auto <arquivos>` para avaliar formatação real. Ver [[fase-f0-estado]].
