---
id: FC2-F3-08
title: Ações da tela Cartões (pagar fatura, mover, estornar, antecipar)
status: backlog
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
- [ ] CA-01: pagar pré-seleciona a conta de maior saldo, avisa cheque especial e bloqueia acima do limite; depois do pagamento a fatura sai de "em aberto".
- [ ] CA-02: mover atualiza os dois totais; mover para fatura paga é recusado com a mensagem do use-case.
- [ ] CA-03: estorno reduz o total da fatura e não altera saldo de conta corrente.
- [ ] CA-04: antecipar parcelas mostra o desconto e atualiza faturas e limite.
- [ ] CA-05: tela conferida em 390x844 sem rolagem horizontal; só tokens `--fc-*`.
- [ ] CA-06: `npm run lint`, `npm test`, `npx next build` passam.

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
