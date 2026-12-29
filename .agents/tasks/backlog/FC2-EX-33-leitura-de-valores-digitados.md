---
id: FC2-EX-33
title: Leitura de valores digitados: ilegível com aviso, sem arredondar e desconto da antecipação
status: backlog
type: bug
owner: telas-produto
depends_on: []
created_at: 2026-12-29
updated_at: 2026-12-29
affected_modules: [lib-money, components-fc, cartoes, capture]
related_use_cases: []
related_adrs: [ADR-018, ADR-025]
---

# FC2-EX-33 — Leitura de valores digitados

## Contexto
Achados do `qa-revisor` na revisão da FC2-EX-30 (2026-12-29), que passou os campos de dinheiro para texto em formato brasileiro. Nenhum bloqueou aquela task, mas todos envolvem risco de gravar um valor diferente do que a pessoa quis digitar.

## Problema
1. **Desconto da antecipação de parcelas** (`src/app/(app)/cartoes/actions-ui.ts`, perto da linha 195, e `_components/action-sheets.tsx`, perto da 418): usa `parseMoneyToCents`, a função do 1.x que lê `1.250,00` como R$ 1,25. É anterior à FC2-EX-30. A prévia mostra o valor antes de confirmar.
2. **Texto ilegível vale zero sem aviso** no `MoneyField` (`src/components/fc/field.tsx`): `1,234.56`, `12,50,` ou `.` ficam no campo e o formulário recebe 0. Em Flex, limite do cartão, cheque especial e saldo inicial isso pode gravar zero ou omitir o valor. Conferir saldo já bloqueia o envio (corrigido na FC2-EX-30).
3. **Arredondamento e ponto ambíguo** em `parseBrlToCents` (`src/lib/money.ts`): `1,505` vira 1,51; `1,234` vira 1,23; `1.5000` vira 15.000,00.
4. **Mensagens de teto sem o número** em cartões, dívidas e renda (as demais já dizem "Valor máximo: R$ ...").
5. **Captura**: o aviso de teto não está ligado ao campo por `aria-describedby` (`src/components/capture/capture-sheet.tsx`, perto da linha 200).

## Objetivo
Nenhum campo de dinheiro grava valor diferente do que está escrito nele: o que não é legível como valor em reais mostra erro no campo e bloqueia o envio.

## Fora de escopo
- Mudar limites de valor ou schema.
- Aceitar valores negativos por digitação (o sinal continua vindo do tipo do lançamento ou do seletor Positivo/Negativo).

## Comportamento atual
Ver Problema. `acceptMoneyTyping` já recusa caracteres fora de dígito, ponto e vírgula.

## Comportamento esperado
- `MoneyField` expõe o estado "ilegível" (por exemplo `onChangeCents(null)` ou um callback de validade) e mostra "Valor inválido" no próprio campo; os formulários não enviam nesse estado.
- `parseBrlToCents` recusa mais de duas casas depois da vírgula e ponto seguido de quatro ou mais dígitos sem vírgula; decisão sobre `1,234` registrada na task.
- O desconto da antecipação usa `MoneyField`/`parseBrlToCents`; `parseMoneyToCents` deixa de ter chamadores em telas (remover a função se não sobrar nenhum, com os testes).
- Mensagens de teto de cartões, dívidas e renda com o limite, via `maxValueMessage`.

## Critérios de aceitação
- [ ] CA-01: tabela de entradas (as da revisão da FC2-EX-30, registradas naquela task) com o resultado novo, coberta por teste unitário.
- [ ] CA-02: em cada formulário com `MoneyField`, texto ilegível mostra erro no campo e o botão de salvar não envia; verificado no navegador em pelo menos Flex, nova conta e limite do cartão.
- [ ] CA-03: desconto da antecipação com `1.250,00` é lido como R$ 1.250,00; teste cobre.
- [ ] CA-04: nenhuma tela chama `parseMoneyToCents` (grep).
- [ ] CA-05: mensagens de teto de cartões, dívidas e renda trazem o limite; contrato das rotas muda só em texto.
- [ ] CA-06: `npm run lint`, `npm test`, `npx next build` passam.

## Impacto técnico
### Backend
Textos de erro nos `http/schemas.ts` de cartões, dívidas e renda.
### Frontend
`src/lib/money.ts`, `src/components/fc/field.tsx`, formulários que usam `MoneyField`, sheets de Cartões, captura.
### Banco de dados
Nenhum.
### Integrações
Tools e MCP que reutilizam os schemas: conferir que só o texto muda.
### Segurança
Nenhum.

## Plano de implementação
- [ ] Etapa 1: regra de leitura e testes.
- [ ] Etapa 2: estado ilegível no `MoneyField` e nos formulários.
- [ ] Etapa 3: antecipação, mensagens de teto e `aria-describedby` da captura.

## Estratégia de testes
- [ ] Unitários: leitura de valores; desconto da antecipação.
- [ ] Manual: formulários no ambiente sintético (`docs/ui/testadores.md`).

## Regras de negócio
- RN-01: dinheiro em centavos `Int`; nenhuma regra de negócio em rota ou componente (ADR-025).
- RN-02: só tokens `--fc-*` e primitivos de `src/components/fc/` (ADR-018).

## Riscos e rollback
Mudança de leitura de dinheiro: revisão do `qa-revisor` com a tabela de entradas é obrigatória. Reverter o commit restaura o comportamento anterior.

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
