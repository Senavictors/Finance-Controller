---
id: FC2-EX-21
title: Identificadores do dono na importação
status: completed
type: feature
owner: ia-integracoes
created_at: 2026-12-27
updated_at: 2026-12-27
affected_modules: [owner-identifiers, imports, tools, matching, ledger]
related_use_cases: [importEntries, importFile, undoImportBatch, saveOwnerIdentifiers]
related_adrs: [ADR-025, ADR-033]
---

# FC2-EX-21 — Identificadores do dono na importação

## Contexto
A FC2-EX-20 só reconhece transferência quando os dois lados já existem. O dono decidiu cadastrar nome e CNPJ do MEI para o lado único, e reforçou três pontos.

## Critérios de aceitação (pedido do dono)
- [x] Cadastro de nome e CNPJ no banco, preenchido na tela, nunca em repositório nem log; sem CPF.
- [x] Contraparte que bate nunca vira gasto nem renda.
- [x] Outra conta certa: grava transferência; senão fica de fora em "transferência sem par", com escolha da conta.
- [x] O extrato da outra conta reconhece a perna já criada, nas duas ordens.
- [x] Soma do dia fica de fora sem confirmação.
- [x] Casos 3, 4 e 5: par conferido não é alterado; lista e diz o que fazer.
- [x] Pagamento de fatura de fora aparece com data, valor e aviso de saldo; já registrado é duplicado.

## Registro de execução
- Cadastro em `memories` (chave reservada), sem migration; módulo `owner-identifiers`.
- Regra em `imports/domain/owner-match.ts`; orquestração em `imports/application/settle-own.ts`.
- `ParsedRow.original` (só em memória) nos extratos em PDF (Nubank e Itaú), que removem o documento da contraparte.
- `comparableBalance` exportado pela API pública do ledger.
- Detalhe em `docs/domain/imports.md` e `docs/domain/identificadores-do-dono.md`.

## Limites conhecidos
- Linha de cartão fica fora da regra.
- Nome cortado pelo banco não casa.
- Transferência real repetida (mesmo valor, até 1 dia) pode ser absorvida por uma perna ainda não confirmada por aquela conta.
- `saldoDivergenteDoBanco` não soma os itens barrados por período conferido.

## Validação
- `npx tsc --noEmit -p .`: sem erros.
- `npm run lint`: sem erros.
- `npm test`: 268 arquivos passaram e 11 pulados; 3644 testes passaram e 104 pulados.
- `npm run guard:data`: 195 passaram.
- Testes dedicados: `tools/domains/importacao-identificadores.test.ts`, `owner-identifiers/owner-identifiers.test.ts`.
- Não verificado: Postgres real e a tela no navegador.
