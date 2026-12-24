---
estado: real
fonte: src/server/modules/matching/, src/server/modules/recurring/; task FC2-F4-04; ADR-020, ADR-004
ultima-revisao: 2026-12-24
---

# Matching de previstos, transferências e pagamentos de fatura

## Previsto x lançamento real
Depois de gravar um lançamento efetivado, `matchIncomingTransaction` (regras em `recorrencias.md`) roda em três pontos: importação (lote e arquivo), captura e a tool `criar_lancamento`. `MATCHED` confirma o previsto; `AMBIGUOUS` devolve candidatos (`pendingMatches`, `match`, `previstosPossiveis`) para o dono decidir com `casar_lancamento_com_previsto`. Compra no cartão não passa pelo matching.

Lançamento com chave de pedido (`capture:<id>`, `mcp:<id>`) também casa: o previsto mantém a chave da ocorrência e guarda o pedido em `importHash = alias:<chave>`. Repetir o pedido devolve o mesmo lançamento. Desfazer a captura apaga o efetivado e recria o previsto (data da chave, valor e descrição do confirmado).

## Transferência entre contas próprias
Saída e entrada de mesmo valor, contas diferentes (fora cartão), até 1 dia. Pontuação: 0,6 + data (0,2 ou 0,1) + descrição (0,2). `ambiguous` quando uma ponta tem mais de um par.

## Pagamento de fatura
Saída de conta entre o fechamento e 45 dias após o vencimento. Valor igual ao aberto (total), ou menor que o aberto com "fatura" na descrição (parcial); nunca acima.

## Aplicar
Nada é automático. Os dois originais (ou o original) são substituídos pelo par na mesma transação, que herda `importHash`, lote e chave de pedido; os ids mudam e a descrição da entrada vai para as notas. São recusados: par já existente, previsto de série, estorno, parcela, conciliado e editado à mão.

## Limitações
- O par tem uma data só (a da saída); categoria original é descartada.
- Previsto confirmado sozinho (`autoConfirm`) antes da importação ainda duplica.
- Linha de extrato que o importador ignora por ser pagamento de fatura ou transferência não entra, então não há o que converter.
- Parcela importada de fatura x compra parcelada já lançada não é casada.
