---
id: FC2-EX-34
title: Prévia da antecipação com desconto inválido e acabamento do campo de valor
status: backlog
type: bug
owner: telas-produto
depends_on: []
created_at: 2026-12-29
updated_at: 2026-12-29
affected_modules: [cartoes, components-fc, goals]
related_use_cases: [advanceInstallments]
related_adrs: [ADR-018, ADR-025]
---

# FC2-EX-34 — Prévia da antecipação com desconto inválido e acabamento do campo de valor

## Contexto
Sobras da revisão da FC2-EX-33 (2026-12-29). Nenhuma grava valor errado; todas são atrito de tela.

## Problema
1. No sheet "Antecipar parcelas", um desconto maior que o total das parcelas marcadas deixa o botão habilitado; o servidor recusa (`INVALID_DISCOUNT` em `advance-installments.ts`). A tela deveria avisar antes.
2. Campo de valor (`src/components/fc/field.tsx`): "Valor inválido" pisca enquanto a pessoa digita um número com pontos de milhar (`1.250.` até completar o grupo). Sugestão: mostrar o erro só ao sair do campo ou ao tentar enviar.
3. Campo de valor no WebKit: ao tocar no meio do texto, a troca de formato no foco leva o cursor para o fim. Conferir no iPhone real (cursor, seleção, teclado) antes de mexer.
4. `src/server/modules/goals/domain/rules.ts` ainda diz "Valor acima do limite." sem o número (texto de domínio: a mudança é do papel `dominio-financeiro`).

## Objetivo
A tela de antecipação não oferece um envio que o servidor vai recusar, e o campo de valor não acusa erro no meio de uma digitação válida.

## Fora de escopo
Mudar a regra de leitura de valores ou os limites.

## Critérios de aceitação
- [ ] CA-01: desconto maior que o total marcado mostra erro no campo e desabilita o botão; teste da função que monta o corpo.
- [ ] CA-02: digitar `1.250.000,00` caractere a caractere não mostra "Valor inválido" em nenhum passo; texto ilegível ao sair do campo ou ao enviar continua barrado.
- [ ] CA-03: registro do que foi visto no iPhone real para o item 3; correção só se reproduzir.
- [ ] CA-04: mensagem de limite de metas com o número.
- [ ] CA-05: `npm run lint`, `npm test`, `npx next build` passam.

## Regras de negócio
- RN-01: nenhuma regra de negócio em componente; a validação de tela espelha a do use-case, que continua sendo a autoridade (ADR-025).
- RN-02: só tokens `--fc-*` e primitivos (ADR-018).

## Impacto técnico
### Frontend
`src/app/(app)/cartoes/actions-ui.ts`, `_components/action-sheets.tsx`, `src/components/fc/field.tsx`.
### Backend
Texto em `goals/domain/rules.ts`.
### Banco de dados
Nenhum.

## Estratégia de testes
- [ ] Unitários: corpo da antecipação; estado de erro do campo.
- [ ] Manual: ambiente sintético (`docs/ui/testadores.md`) e iPhone real.

## Riscos e rollback
Baixo; reverter o commit.

## Registro de execução
### Alterações realizadas
### Arquivos principais
### Decisões
### Divergências
### Pendências

## Validação
Comandos e resultados.
