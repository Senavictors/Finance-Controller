---
estado: real
fonte: src/app/(app)/lancamentos/ (task FC2-F2-05)
ultima-revisao: FC2-F2-05 2026-12-23
---

# Tela Lançamentos

`/lancamentos?mes=AAAA-MM`: totais do mês, busca, filtros rápidos (Tudo, Gastos, Entradas, A confirmar) e lista por dia. Busca e filtros rodam no cliente. Lançamentos com `excludeFromBudget` (transferências e pagamento de fatura incluídos) não aparecem na lista.

## Editar
Tocar numa linha abre o sheet "Editar lançamento", que busca o detalhe em `GET /api/transactions/[id]`. As categorias vêm do servidor junto com a página. Salvar envia `PATCH` só com o que mudou, mostra um toast e atualiza lista e totais.

O que pode mudar (`txn-edit.ts`; quem barra de verdade é o ledger):

| Lançamento | Edita | Excluir |
|---|---|---|
| Despesa ou entrada comum | descrição, valor, categoria, data, situação (Previsto, A confirmar, Confirmado) | sim |
| Tarifa ou juros | descrição, valor, categoria, data | sim |
| Ajuste | descrição, categoria, data | sim |
| Transferência ou pagamento de fatura | descrição, valor, data (valem para as duas pernas) | sim, as duas |
| Compra em fatura de cartão | descrição, categoria | não (aba Cartões) |
| Conciliado | categoria | não |

Categorias oferecidas: despesa para saída e estorno, receita para entrada, mais "Sem categoria". A categoria atual sempre permanece na lista.

## Excluir com Desfazer
Não há soft delete: a exclusão é adiada (`deferred-delete.ts`). A linha some na hora, um toast oferece "Desfazer" por 6 s e o `DELETE` só sai quando a janela acaba, ou de imediato em `pagehide` e ao sair da tela (`keepalive`). Falha reexibe a linha e mostra um toast de erro. Os totais do cabeçalho mudam quando o `DELETE` é confirmado.

## Limitações
- Valor com ponto de milhar digitado ("1.250,00") não é aceito corretamente por `MoneyField`; digite "1250,00".
- Encerrar o app à força durante os 6 s pode descartar a exclusão (o lançamento reaparece).
- Conta do lançamento e parcelas não são editáveis aqui.
