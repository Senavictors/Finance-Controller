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

## Parecer do QA

Veredito: APROVADO COM RESSALVAS (revisão independente de `07fa9c4..77471d2`, 2026-12-27). Nenhum achado bloqueia a publicação; 1 e 2 devem ser corrigidos logo. Os `it.fails` em "QA: defeitos abertos" (`importacao-identificadores.test.ts`) reproduzem os achados.

| Critério | Atendido | Evidência |
|---|---|---|
| Cadastro só na tela, fora de repositório e log | Sim | rota exige sessão e não aceita o token do conector; só um arquivo lê `memories`; `guard:data` |
| Contraparte que bate nunca vira gasto nem renda | Sim na importação | lançamento manual já gravado como gasto continua gasto (achado 6) |
| Outra conta certa ou "transferência sem par" | Sim, com ressalva | achado 2 |
| Extrato da outra conta reconhece a perna | Sim, com ressalva | achado 1 |
| Soma do dia fica de fora | Sim | "soma do dia" |
| Par conferido não é alterado | Sim | "par já conferido não é alterado sozinho" e teste do QA com lado efetivado |
| Pagamento de fatura de fora aparece; registrado é duplicado | Sim | ver achado 1 do parecer da FC2-EX-20 |

Achados:
1. Importante. Perna conciliada (ou criada à mão) nunca é carimbada (`import-entries.ts:1174`) ou só é carimbada depois de absorver: transferência real de mesmo valor até 1 dia depois some como "já registrada", em toda importação seguinte, sem como forçar e com `saldoDivergenteDoBanco` 0. Reprodução: PJ para PF 500,00 em 02/10, conferir a PF, importar na PF um arquivo só com 500,00 em 03/10. O limite documentado não cobre a repetição. Sugestão: carimbar também a conciliada (`setTransactionLinks` aceita) e, em data diferente, pedir confirmação.
2. Importante. Em `OTHER_SIDE_EXISTS`, o `oQueFazer` manda reenviar com `contasDasTransferencias` (`tools/import-report.ts:122`); seguir isso cria a segunda perna ao lado do lançamento existente e a conta fica com o valor em dobro (500,00 viram 1.000,00). O texto deve mandar conferir ou excluir o lançamento existente antes.
3. Menor. Se a criação do par falha com as duas pontas no lote, a segunda linha não aparece em nenhuma lista (`import-entries.ts:1369`).
4. Menor. Queda entre gravar e fechar o lote: ele fica `PENDING` (desfazer recusa) e o `merge_log` se perde; o reenvio fecha o lote sem os pares. Mitigação: gravar o `merge_log` a cada par.
5. Menor. "NOME - ME" casa com o nome cadastrado, porque o hífen separa trechos (`owner-match.ts:84`).
6. Menor. Gasto manual com a mesma descrição de uma linha do dono responde só "já existente"; forçar cria a transferência e mantém o gasto.
7. Menor. Na tela, se o `GET` falhar os campos ficam vazios e "Salvar" apaga o cadastro (`owner-identifiers-card.tsx`).

Validação: a mesma do parecer da FC2-EX-20. Não verificado: Postgres real, navegador, `next build`.

### Correções (2026-12-27)

1. Perna: certa só no mesmo dia e não consumida (carimbada mesmo conciliada); a ±1 dia é possível duplicado.
2. Outra conta com o valor: lista `lancamentosExistentes` e só grava com `converterLancamentoId` ou `doisMovimentos`.
3. Falha ao criar o par: as duas linhas vão para `failedEntries`/`linhasComErro`.
4. Queda no meio: `merge_log` por item; desfazer aceita `PENDING` parado há 15 minutos; reenvio fecha o lote.
5. "NOME - ME/MEI/LTDA/EIRELI/S.A." não casa por nome.
6. Linha já gravada como lançamento comum vai para `transferenciasPossiveis`; forçar não duplica.
7. Tela: sem a carga, salvar e remover ficam desabilitados; lista vazia só por "Remover".

Os `it.fails` viraram `it`. Substituem os limites conhecidos "perna ainda não confirmada até 1 dia" (agora só no mesmo dia) e "`saldoDivergenteDoBanco` não soma período conferido" (agora soma).
