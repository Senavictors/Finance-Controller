---
estado: parcial
fonte: src/server/modules/review/, src/server/modules/tools/domains/revisao.ts, src/app/(app)/lancamentos/inbox/ (task FC2-F4-05)
ultima-revisao: FC2-F4-05 2026-12-24
---

# Inbox de revisão

`/lancamentos/inbox` (segmentos "Todos | Inbox N"). O caminho principal é o conector; a tela complementa.

## Fila
Entram lançamentos `NEEDS_REVIEW` não previstos e não adiados. Motivos: sem categoria, pode ser um previsto, pode ser transferência ou pagamento de fatura, possível duplicado (mesma conta, valor e estabelecimento, até 1 dia), a confirmar. Ordem: match pendente, data, valor. Até 2 sugestões explicadas: regra, depois memória do estabelecimento.

## Ações
- Tela: Aceitar sugestão (ou Confirmar), Escolher categoria (com "sempre usar neste estabelecimento", que cria ou atualiza uma regra do dono), Adiar até amanhã. O envio espera 6 s, com Desfazer. Teclado: `X`, `E`, `Z`.
- Conector: `listar_para_revisao`, `resumo_da_revisao`, `revisar_lancamento`, `revisar_em_lote`, `adiar_revisao`.

## Pendência no ledger
O ledger não grava `review` nem `reviewSnoozedUntil`. Até existir `uow.setReviewState(id, { review?: 'REVIEWED', snoozedUntil?: Date })`, a categoria é gravada mas o item continua na fila (`revisado: false`) e adiar é recusado. O módulo `review` usa o método assim que ele existir.

## Fora por enquanto
Swipe, setas e `R`, aceitar match ou transferência pela tela (use o conector), badge na aba, regra aprendida e prévia de regra.
