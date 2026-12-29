---
name: disco-cheio-ondas-em-serie
description: O notebook do dono está quase sem disco; ondas rodam em série no checkout principal, sem worktree por agente, e sobras são limpas no fim
metadata:
  type: feedback
---

O notebook do dono tem pouco espaço em disco (C: de 238 GB, chegou a 20 GB livres em 2026-12-28) e ele pediu explicitamente que nada baixado ou criado pela sessão prejudique o computador.

**Why:** cada worktree de agente pede `npm ci` próprio; em 2026-12-29 havia 57 worktrees antigos em `.claude/worktrees`. O dono mandou checar e apagar os já integrados.

**How to apply:**
- Onda com 2+ tasks: preferir execução em série no checkout principal (implementador, depois `qa-revisor`, depois commit), com um único `npm run testers:dev` na porta 3110 compartilhado. Só usar `isolation: worktree` se o dono pedir velocidade e houver espaço. Ver [[worktree-base-e-crlf]].
- Ao terminar: encerrar pelo PID os servidores que subi, apagar downloads e caches que criei e dizer quanto espaço voltou.
- Worktree só é removido se a branch for ancestral da branch atual (ou `git cherry` sem `+`) e `git status` estiver limpo; os demais ficam e são listados ao dono. Worktrees de sessão (`.claude/worktrees/fc2-*`) pertencem a outras sessões do app: não tocar.
- Rodada de testadores com persona: procedimento e limites em `docs/ui/testadores.md`.
