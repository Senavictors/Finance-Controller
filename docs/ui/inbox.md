---
estado: parcial
fonte: src/server/modules/review/, src/server/modules/tools/domains/revisao.ts, src/app/(app)/lancamentos/inbox/, src/components/category-picker/ (tasks FC2-F4-05, FC2-EX-31)
ultima-revisao: FC2-EX-31 2026-12-29
---

# Inbox de revisão

`/lancamentos/inbox` (segmentos "Todos | Inbox N"). O caminho principal é o conector; a tela complementa.

## Fila
Entram lançamentos `NEEDS_REVIEW` não previstos e não adiados. O ajuste da conferência de saldo não entra. Lançamento criado por `criar_lancamento` sem categoria entra. Motivos: sem categoria, pode ser um previsto, pode ser transferência ou pagamento de fatura, possível duplicado (mesma conta, valor e estabelecimento, até 1 dia), a confirmar. Ordem: match pendente, data, valor. Até 2 sugestões explicadas: regra, depois memória do estabelecimento.

## Ações
- Tela: Aceitar sugestão (ou Confirmar), Escolher categoria (com "sempre usar neste estabelecimento", que cria ou atualiza uma regra do dono; em Pix, TED e boleto a regra usa a contraparte na descrição, e sem parte específica nenhuma regra é criada e a tela avisa), Adiar até amanhã. O envio espera 6 s, com Desfazer. Teclado: `X`, `E`, `Z`.
- Escolher categoria usa o `CategoryPicker` da captura (busca sem acento; ver [`captura.md`](captura.md)) em chips, com os filhos logo depois do pai.
- Conector: `listar_para_revisao`, `resumo_da_revisao`, `revisar_lancamento`, `revisar_em_lote`, `adiar_revisao`.

## Escrita no ledger
`review` e `reviewSnoozedUntil` são gravados por `uow.setReviewState(id, { review?, snoozedUntil? })` (também `ledger.setReviewState`); marcar `REVIEWED` cancela o adiamento. Lançamento conciliado pode ser revisado. A fila e o contador consultam só `NEEDS_REVIEW`; previstos e duplicados são lidos apenas nos dias próximos aos pendentes.

## Fora por enquanto
Swipe, setas e `R`, aceitar match ou transferência pela tela (use o conector), badge na aba, regra aprendida e prévia de regra.
