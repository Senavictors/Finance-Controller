---
id: FC2-EX-33
title: Leitura de valores digitados: ilegível com aviso, sem arredondar e desconto da antecipação
status: completed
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
- [x] CA-01: tabela de entradas (as da revisão da FC2-EX-30, registradas naquela task) com o resultado novo, coberta por teste unitário.
- [x] CA-02: em cada formulário com `MoneyField`, texto ilegível mostra erro no campo e o botão de salvar não envia; verificado no navegador em pelo menos Flex, nova conta e limite do cartão.
- [x] CA-03: desconto da antecipação com `1.250,00` é lido como R$ 1.250,00; teste cobre.
- [x] CA-04: nenhuma tela chama `parseMoneyToCents` (grep).
- [x] CA-05: mensagens de teto de cartões, dívidas e renda trazem o limite; contrato das rotas muda só em texto.
- [x] CA-06: `npm run lint`, `npm test`, `npx next build` passam.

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
- `parseBrlToCents` não arredonda nem adivinha: mais de 2 casas, milhar malformado e `1.5000` são ilegíveis.
- `MoneyField` mostra "Valor inválido" no próprio campo; os envios de formulário começam por `blockIllegibleMoney(raiz)`, que foca o campo e não envia.
- Desconto da antecipação passou a `MoneyField`; `parseMoneyToCents` removida (não sobrou chamador).
- Teto de cartões, dívidas e renda com o limite (`maxValueMessage`).
- Captura: a linha de texto aponta o aviso de teto por `aria-describedby`.
- 2026-12-29 (orquestrador, antes do QA): ao focar, o campo mostra o valor sem ponto de milhar (`formatCentsToEditInput`) e ao sair volta ao formato com milhar, para que acrescentar um dígito a `1.250,00` não vire milhar malformado.
- 2026-12-29 (qa-revisor): a alteração recusada pelo campo não sobe mais ao pai (Conferir saldo lia o texto cru colado e enviava saldo 0; defeito introduzido pelo `acceptMoneyTyping` no commit da FC2-EX-30); o foco por Tab mantém a seleção.
### Arquivos principais
`src/lib/money.ts`, `src/components/fc/field.tsx`, `src/components/planejar/form-kit.tsx`, `src/app/(app)/cartoes/`, `src/app/(app)/mais/contas/account-sheet.tsx`, `src/app/(app)/lancamentos/`, `src/components/capture/capture-sheet.tsx`, `http/schemas.ts` de cards, debts e income.
### Decisões
- Estado ilegível: marca no DOM (`data-illegible`) consultada no envio, mais um segundo argumento `illegible` em `onChangeCents` para quem monta o corpo durante a digitação (só a antecipação). Os demais chamadores não mudam de assinatura e o campo desmontado não deixa estado preso.
- `1,234`: ilegível. `1.234.5`, `12.34.567,00`, `1.2500,00`, `1234.567` e `0.500`: ilegíveis (grupo inicial de 1 a 3 dígitos sem zero à esquerda, demais com 3).
### Divergências
Nenhuma.
### Pendências
- Ao editar um valor já formatado acrescentando dígito (`1.250,00` para `1.2500,00`), aparece "Valor inválido" até apagar o ponto. Possível melhoria: tirar o milhar ao focar o campo.
- Painel de reembolso (`refund-panel.tsx`) não foi provocado no navegador.
- `npx next build` não executado (fica para o QA).

## Validação
- `npm run lint` e `npm run typecheck`: sem erros.
- `npm test`: 295 arquivos e 4045 testes passando (104 pulados).
- `npx prettier --check --end-of-line auto` nos arquivos alterados: ok.
- Navegador (Chromium, 390 px, base sintética): texto ilegível em Flex, nova conta (saldo e cheque especial), limite do cartão, conferir saldo, edição, recorrência, meta, linha, aporte, valor da captura, pagamento parcial e antecipação: erro no campo e nenhuma escrita na API. Antecipação com `1.250,00`: prévia de R$ 1.250,00 (não confirmada). Compra de desejo e estorno parcial: só leitura de código.

### Revisão de QA (2026-12-29): APROVADO
- Correção do QA em `field.tsx`: colar `-12,50` ou `3x 100` num campo vazio de Conferir saldo mantinha o campo vazio, habilitava Conferir e enviava `bankBalance: 0`; a alteração recusada agora não sobe ao pai. Já existia no commit 378c80d.
- Correção do QA em `field.tsx`: a troca para o formato de edição desfazia a seleção do foco por Tab.
- Casos de leitura acrescentados em `money.test.ts`; `docs/ui/componentes.md` descreve o formato no foco.
- `npm run lint`, `typecheck`, `next build` (ambiente de testadores): ok; `npm test`: 4058 passando (104 pulados); `guard:data`: 196; prettier: ok.
- Navegador (base sintética): compra de desejo, estorno parcial, parte de reembolso, captura, Flex e antecipação sem escrita com texto ilegível (Enter e botão).
- Pendências: conferir no iPhone o cursor após a troca no foco (no WebKit o toque no meio foi para o fim); "Valor inválido" pisca ao digitar o segundo ponto de milhar; a prévia da antecipação aceita desconto maior que as parcelas (o servidor recusa); `.claude/agents/orquestrador.md` ainda cita `parseMoneyToCents`.

## Handoff
Link para o handoff ativo, quando aplicável.
