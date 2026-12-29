---
estado: vigente
fonte: FC2-EX-25; plugin web-agent-testers (pierridotite, MIT)
ultima-revisao: 2026-12-29
---

# Testadores de responsividade (web-agent-testers)

Agentes com persona usam o app em navegadores de celular do Playwright, tiram capturas de tela e escrevem um relatório de problemas de layout e de fluxo. Rodam no Claude Code local, contra um ambiente só com dados sintéticos.

## Regra de ouro (Constituição)

Os testadores **nunca** rodam contra o banco de desenvolvimento (`finance_controller`) nem contra a produção: as capturas e os relatórios mostrariam dados reais. O alvo é sempre `http://localhost:3110`, servido por `npm run testers:dev`, que usa o database `fc2_testers`.

## Ambiente

| Peça | Onde | No Git |
|---|---|---|
| Database `fc2_testers`, papel `fc_testers` | container `fc2-db`, 127.0.0.1:5544 | não |
| Conexão e dono de teste | `.env.testers` | não (`.env*`) |
| Credenciais do dono de teste para o plugin | `.claude/settings.local.json` (`env`) | não |
| Nomes das variáveis da conta de teste | `web-agent-testers/accounts.json` | sim (só nomes) |
| Capturas, relatórios, logins salvos, testes gerados | `web-agent-testers/**` | não |

Os scripts em `scripts/testers/` recusam rodar se `DATABASE_URL` ou `DIRECT_URL` não apontarem para `fc2_testers` em `127.0.0.1`/`localhost`, e carregam só `.env.testers`.

O Next e o Prisma ainda abrem o `.env` por conta própria, mas não sobrescrevem variável já definida: valem as de `.env.testers`, e os segredos conhecidos vão vazios (lista em `scripts/testers/load-env.ts`). Uma variável nova que exista só no `.env` chegaria ao servidor de testadores; ao criar uma, inclua-a nessa lista.

O Next permite um só `next dev` por pasta: encerre o `npm run dev` antes. O servidor de testadores também responde na rede local, não só em `localhost`.

## Passo a passo

1. Preparar o banco (migrations e seed sintético; pode repetir):
   ```
   npm run testers:db
   ```
2. Subir o app de testadores na porta 3110:
   ```
   npm run testers:dev
   ```
3. Instalar o plugin, uma vez, no Claude Code:
   ```
   /plugin marketplace add pierridotite/web-agent-testers
   /plugin install web-agent-testers@web-agent-testers
   ```
4. Rodar, em uma sessão nova (para as variáveis do `settings.local.json` valerem):
   ```
   /web-agent-testers:test-site http://localhost:3110 tom amelie lena arjun
   ```
   Na primeira vez o plugin pede para baixar o Playwright e três navegadores para fora do projeto (`~/.web-agent-testers` e `%LOCALAPPDATA%\ms-playwright`).

O login usa a conta `dono` de `web-agent-testers/accounts.json`; o testador digita com `--account dono.email` e `--account dono.password` e nunca vê os valores.

## Personas

As quatro de celular do plugin cobrem os extremos de largura:

| Persona | Aparelho | Ajuste |
|---|---|---|
| `tom` | iPhone SE | tela pequena |
| `amelie` | Pixel 7 | modo escuro |
| `lena` | iPhone 15 Pro Max | movimento reduzido |
| `arjun` | Galaxy S24 | alto contraste |

Os perfis vêm em inglês, francês e alemão; o FC só existe em pt-BR, então achados de "texto não traduzido" são esperados e descartados na triagem. Personas próprias (por exemplo, um iPhone 13 Pro em pt-BR) entram no `personas.json` da pasta do plugin, não neste repositório.

## Triagem

O relatório sai em `web-agent-testers/REPORT.md` e `web-agent-testers/report/index.html`. Os achados não são determinísticos e parte deles é alarme falso: cada um é conferido à mão antes de virar task em `.agents/tasks/backlog/` (`ui-design-system` para primitivos e tokens, `telas-produto` para telas). Só descrições de layout e comportamento entram em tasks e docs; capturas ficam fora do Git.

## Limites

- Não mede desempenho (isso é Lighthouse, FC2-F6-04).
- iPhone roda em WebKit do Playwright, não no Safari real: instalação como PWA, teclado e áreas seguras continuam sendo teste manual no aparelho.
- O WebKit do Playwright no Windows declara suporte a `backdrop-filter` e não desenha o desfoque: barra de abas e sheets parecem mais transparentes do que são (medido na FC2-EX-27). Relato de "vidro transparente" vindo de persona de iPhone só vale depois de conferido no aparelho.
- No Git Bash, `wat goto /rota` precisa de `MSYS_NO_PATHCONV=1`; e `wat save` falha se o caminho tiver verificação de acessibilidade medida (`a11y.ts has no declaration Measure`).
- Os testes Playwright gerados em `web-agent-testers/tests/` ficam fora do Git por enquanto; versioná-los pede decisão própria (dependência nova e CI).
