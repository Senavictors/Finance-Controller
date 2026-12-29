---
id: FC2-EX-30
title: Erros de formulário visíveis, em português e com o campo, e valor em formato brasileiro
status: backlog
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
- [ ] CA-01: os três casos reproduzidos, com a causa real do 400 registrada.
- [ ] CA-02: em cada sheet com formulário (captura, edição, recorrência, meta, conta, conferir saldo, flex), um erro de validação fica visível sem rolar e aponta o campo.
- [ ] CA-03: nenhuma mensagem em inglês chega à tela.
- [ ] CA-04: o campo Valor da edição mostra e aceita `1.234,56`; teste cobre ida e volta com centavos.
- [ ] CA-05: `npm run lint`, `npm test`, `npx next build` passam.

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
### Arquivos principais
### Decisões
### Divergências
### Pendências

## Validação
Comandos e resultados.

## Handoff
Link para o handoff ativo, quando aplicável.
