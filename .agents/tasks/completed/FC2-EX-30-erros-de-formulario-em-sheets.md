---
id: FC2-EX-30
title: Erros de formulário visíveis, em português e com o campo, e valor em formato brasileiro
status: completed
type: bug
owner: telas-produto
depends_on: []
created_at: 2026-12-29
updated_at: 2026-12-29
affected_modules: [capture, lancamentos, planejar, contas, ledger-http]
related_use_cases: []
related_adrs: [ADR-017, ADR-018]
---

# FC2-EX-30 — Erros de formulário visíveis, em português e com o campo, e valor em formato brasileiro

## Contexto
Achado da rodada de testadores com persona de 2026-12-29 (ambiente sintético da FC2-EX-25, ver `docs/ui/testadores.md`). As capturas ficam fora do Git, em `web-agent-testers/runs/<persona>/` na máquina do dono; aqui entram só descrições de layout e comportamento. Achados de agente não são determinísticos: a primeira etapa de toda task é reproduzir.

## Problema
1. No sheet "Editar recorrência", ao salvar com valor inválido a API responde 400 e o aviso aparece no topo do sheet, já rolado para fora: parece que nada aconteceu.
2. O texto do erro é genérico e em inglês ("Validation failed"); em Conferir saldo aparece só "Dados inválidos", e em Nova conta "O saldo inicial deve ser um valor inteiro em centavos", nenhum dizendo o campo nem o limite. Os três casos foram provocados com valores muito altos; a causa provável (limite de `Int` de 32 bits para centavos) é suposição dos testadores.
3. No sheet de edição de lançamento, o campo Valor mostra o número em formato americano (`1234567.89`) em vez de `1.234.567,89`.
Tudo relatado por testadores; nada conferido pelo orquestrador.

## Objetivo
Todo erro de formulário em sheet aparece onde a pessoa está olhando, em português, apontando o campo e o que é aceito; valores monetários em campos seguem o formato brasileiro.

## Fora de escopo
- Mudar limites de valor ou tipos no schema.
- Erros de telas que não são sheet.

## Comportamento atual
- `src/server/modules/ledger/http/error-response.ts` devolve "Validation failed"; rotas de contas devolvem "Dados inválidos".
- Sheets exibem o erro em um banner no topo.
- Atenção: `parseMoneyToCents` do 1.x lê "1.250,00" errado (ver FC2-F2-01); usar as funções atuais de `src/lib/money.ts`.

## Comportamento esperado
- A resposta 400 traz os campos com problema (contrato já existente do Zod, se houver; se for preciso mudar o formato da resposta, é mudança de contrato e pede registro).
- O sheet mostra a mensagem junto do campo e rola até o primeiro campo com erro; o banner geral, se existir, fica visível (junto do botão Salvar ou fixo).
- Mensagens em pt-BR, com o limite quando houver ("Valor máximo: R$ ...").
- Campo Valor da edição preenchido e lido em formato brasileiro.

## Critérios de aceitação
- [x] CA-01: os três casos reproduzidos, com a causa real do 400 registrada.
- [x] CA-02: em cada sheet com formulário (captura, edição, recorrência, meta, conta, conferir saldo, flex), um erro de validação fica visível sem rolar e aponta o campo.
- [x] CA-03: nenhuma mensagem em inglês chega à tela.
- [x] CA-04: o campo Valor da edição mostra e aceita `1.234,56`; teste cobre ida e volta com centavos.
- [x] CA-05: `npm run lint`, `npm test`, `npx next build` passam.

## Impacto técnico
### Backend
Mapeamento de erro nas camadas `http/` (sem regra de negócio em rota). Se o formato da resposta mudar, apoio do `api-servidor`.
### Frontend
Sheets citados; `src/components/fc/field.tsx` para o erro por campo.
### Banco de dados
Nenhum.
### Integrações
Tools e MCP usam os mesmos use-cases: confirmar que a mensagem deles não regride.
### Segurança
Mensagem de erro não expõe detalhe interno.

## Plano de implementação
- [ ] Etapa 1: reproduzir e achar a causa do 400.
- [ ] Etapa 2: erro por campo e rolagem até ele.
- [ ] Etapa 3: mensagens em pt-BR e formato do campo Valor.

## Estratégia de testes
- [ ] Unitários: mapeamento de erro; formatação e leitura do valor.
- [ ] Manual: cada sheet em 390 px, com erro no último campo.

## Regras de negócio
- RN-01: só tokens `--fc-*` e primitivos de `src/components/fc/` (Constituição, ADR-018); nenhum valor literal de cor, raio, sombra ou duração.
- RN-02: nenhuma mudança de regra financeira, schema ou contrato de API fora do que a task declara.
- RN-03: verificação visual sempre no ambiente sintético (`npm run testers:db` e `npm run testers:dev`, porta 3110), nunca com dados reais em captura versionada.

## Riscos e rollback
Mudanças visuais isoladas; reverter o commit restaura o estado anterior.

## Registro de execução
### Alterações realizadas
- Causa reproduzida (2026-12-29, porta 3110): o 400 vem do teto de 2.000.000.000 centavos (R$ 20.000.000,00) validado pelo Zod das rotas (ledger, recorrência, orçamento, metas, conferência) e, no saldo inicial de conta, por `validateOpeningBalance`, cuja mensagem não cita o limite. Não é estouro de `Int` no banco.
- "Validation failed" vinha de `mapErrorToHttp`; "Dados inválidos" de Conferir saldo ignorava os `details`; nos sheets de Planejar o aviso ficava no topo (fora da vista) e o do Flex ia para um toast. Em metas, a mensagem por campo era a padrão do Zod, em inglês.
- Erro por campo em todos os sheets listados (e linha de orçamento, aporte e compra de desejo), com rolagem até o campo (`useRevealError`); aviso geral junto do botão.
- `MoneyField` passou a ser texto em pt-BR (`1.234,56`), com leitura em `parseBrlToCents`.
- 2026-12-29 (orquestrador, após o parecer do QA): o campo de valor ignora alteração com caractere fora de dígito, ponto e vírgula (`acceptMoneyTyping` em `src/lib/money.ts`), em vez de descartar os caracteres e montar um número com o resto. Conferido no navegador: colar `3x 100` ou `-12,50` não altera o campo; `R$ 45,90` colado vira `45,90`; letras digitadas são ignoradas.
### Arquivos principais
`src/lib/api-errors.ts`, `src/lib/money.ts`, `src/components/fc/field.tsx`, `src/components/planejar/*`, `src/app/(app)/lancamentos/`, `src/app/(app)/mais/contas/`, `src/*/modules/*/http/`.
### Decisões
- Nenhuma chave nova no corpo da resposta: os `details` do Zod já traziam o campo. Mudou só o texto: `error` do mapeador do ledger (de "Validation failed" para "Dados inválidos") e as mensagens de teto ("Valor máximo: R$ 20.000.000,00"). Status, `code` e limites iguais.
- Teto nos três campos de dinheiro de conta declarado no schema HTTP com `abort: true`, para não somar a mensagem do domínio.
### Divergências
- O `MoneyField` é primitivo: o formato brasileiro vale também para os demais campos de dinheiro (Cartões, captura, flex).
### Pendências
- Rotas de cartões, dívidas e renda ainda têm mensagens de teto sem o limite (fora dos sheets desta task).
- Compra de desejo, confirmação, valor de reembolso e edição de conta não foram provocados no navegador.

## Validação
- `npm run typecheck` e `npm run lint`: sem erros.
- `npm test`: 292 arquivos e 4011 testes passando (104 pulados); `npm run guard:data`: 196 testes passando.
- `npx prettier --check --end-of-line auto` nos arquivos alterados: ok.
- Navegador (Chromium, base sintética): 390 px para edição, recorrência, meta, flex, linha, aporte, conta, conta cartão, conferir saldo e captura; 320 px para os mesmos, menos aporte. Erro visível sem rolar e junto do campo; ida e volta de `1.234,56` na edição conferida.
- `npx next build`: não executado (fica para o QA).

### Revisão de QA (2026-12-29): APROVADO
- Correção do QA: em Conferir saldo, texto ilegível (`abc`, `.`, `1,234.56`, `12,50,`) habilitava Conferir e enviava saldo 0; `isAmountTyped` agora exige valor legível (teste em `reconcile-ui.test.ts`).
- Docs: mensagem "Dados inválidos" em `docs/api/transactions.md`; `MoneyField` em `docs/ui/componentes.md`; limitação resolvida removida de `docs/ui/lancamentos.md`.
- `npx next build` (ambiente de testadores), lint, typecheck: ok. `npm test`: 4012 passando (104 pulados); `guard:data`: 196; prettier nos arquivos alterados: ok.
- Navegador 390 e 320 px: erro visível, no campo, nos sheets de recorrência, edição, meta, flex, linha, aporte, conta, cartão e conferir saldo; ida e volta de 0,01, 0,10, 1.000,00 e 12.345.678,91 na edição; 401, 500 e falha de rede simulados sem mensagem em inglês.

### Pendências do QA
- Antecipar parcelas (`action-sheets.tsx`, `advanceBody`): o desconto ainda usa `parseMoneyToCents`; `1.250,00` vira R$ 1,25 (anterior a esta task).
- `MoneyField` descarta caracteres: colar `3x 100` vira 3.100,00 e `-12,50` vira 12,50. Proposta: ignorar a alteração que traga caracteres fora de dígito, ponto, vírgula, `R$` e espaço.
- `MoneyField` ilegível vale 0 sem aviso (em Flex, limite, cheque especial e saldo inicial pode gravar zero ou omitir). Já era assim com `type="number"`. Proposta: erro no campo e bloqueio do envio.
- `1,505` é arredondado para 1,51 e `1.5000` vira 15.000,00; avaliar recusar.
- Captura: o aviso de teto não está ligado ao campo por `aria-describedby` (é região `status`).

## Handoff
Link para o handoff ativo, quando aplicável.
