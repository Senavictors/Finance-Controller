---
id: FC2-F3-08
title: Ações da tela Cartões (pagar fatura, mover, estornar, antecipar)
status: completed
type: feature
phase: F3
wave: 2
owner: telas-produto
depends_on: [FC2-F3-06, FC2-F1-03]
created_at: 2026-12-24
updated_at: 2026-12-24
affected_modules: [app-cartoes, cards]
related_use_cases: [payStatement, moveTransactionToStatement, refundCardTransaction, advanceInstallments]
related_adrs: [ADR-004, ADR-008, ADR-018, ADR-019]
---

# FC2-F3-08 — Ações da tela Cartões

## Contexto
A FC2-F3-06 entregou a tela `/cartoes` só de leitura (escopo reduzido em 2026-12-23). Os use-cases de pagamento, mover, estorno e antecipação existem desde a FC2-F1-03 e têm rotas; faltam os sheets. O histórico do dono foi importado sem pagamentos de fatura, então todas as faturas passadas aparecem em aberto até que os pagamentos sejam lançados.

## Objetivo
Completar os critérios que ficaram abertos na FC2-F3-06:
1. "Pagar fatura": sheet que sugere a conta de maior saldo, avisa uso do cheque especial e bloqueia acima do limite (CA-04 da F3-06).
2. Mover lançamento para outra fatura (CA-07) e estornar (CA-08), pelo menu do lançamento.
3. Antecipar parcelas de uma compra parcelada.
4. No resumo "faturas anteriores em aberto", mostrar o vencimento da próxima a pagar; no histórico, não repetir `aria-current` (achados menores do QA).
5. Verificação em 390x844 no iPhone (CA-01) e, se houver visual de cartão por emissor, contraste 4,5:1 (CA-09).

## Fora de escopo
Regras de domínio (já na FC2-F1-03); cadastro de cartão (Mais > Contas).

## Critérios de aceitação
- [x] CA-01: pagar pré-seleciona a conta de maior saldo, avisa cheque especial e bloqueia acima do limite; depois do pagamento a fatura sai de "em aberto".
- [x] CA-02: mover atualiza os dois totais; mover para fatura paga é recusado com a mensagem do use-case.
- [x] CA-03: estorno reduz o total da fatura e não altera saldo de conta corrente.
- [x] CA-04: antecipar parcelas mostra o desconto e atualiza faturas e limite.
- [ ] CA-05: tela conferida em 390x844 sem rolagem horizontal; só tokens `--fc-*`.
- [ ] CA-06: `npm run lint`, `npm test`, `npx next build` passam.

## Registro de execução
### Alterações realizadas
Sheets de pagar fatura, mover lançamento, estornar, antecipar parcelas e excluir compra parcelada; resumo de anteriores em aberto mostra a próxima a pagar, com botão; histórico não repete `aria-current`.
### Arquivos principais
`src/app/(app)/cartoes/`: `actions-ui.ts`, `actions-ui.test.ts`, `_components/action-sheets.tsx`, `_components/card-actions.tsx`, `_components/cards-view.tsx`, `page.tsx`. `docs/ui/padroes-de-tela.md`.
### Decisões
- Chama as rotas existentes; nenhum use-case, rota ou tool alterado.
- A página lê as compras (ids e parcelas) por `getCartoesDeps().listPurchases`, porque o serviço de cartões não expõe essa leitura.
- Aviso de cheque especial usa o domínio `overdraftWarning`; "maior saldo" é o saldo atual, com contas PJ por último.
- Desfazer só em mover (volta à fatura de origem). Pagar, estornar, antecipar e excluir usam confirmação em dois toques.
### Divergências
- O bloqueio acima do limite do cheque especial existe só na tela: `payStatement` (RN-07 do domínio) apenas avisa, então tool e rota aceitam.
- A sugestão de `getStatementDetail` usa o disponível (saldo mais limite); a tela segue a task (maior saldo).
- A soma das parcelas marcadas na antecipação é calculada na tela, só para exibição.
### Pendências
- CA-05: conferir no iPhone (390x844); não houve teste em navegador.
- CA-06: `npx next build` e `npm test` completo não foram rodados nesta execução (build vetado pela instrução da execução).
- Expor `listPurchases` no serviço de cartões (`api-servidor`).
- Desfazer de pagamento e estorno; custo estimado de juros no aviso; visual por emissor.
- Estorno "Total" usa o valor do lançamento: se já houve estorno parcial, o use-case recusa e é preciso usar "Parcial".
- Envio e erro foram testados por renderização com estado injetado; o fluxo de toques não tem teste de interação.
- Revisão do `qa-revisor` pendente.

## Validação
- `npx tsc --noEmit -p .`: sem erros.
- `npx eslint "src/app/(app)/cartoes" src/components`: sem erros.
- `npx vitest run "src/app/(app)/cartoes" src/components tests/guards`: 25 arquivos, 413 testes, todos passaram.
- `npm run guard:data`: 4 arquivos, 195 testes, todos passaram.

## Handoff
Não se aplica.
