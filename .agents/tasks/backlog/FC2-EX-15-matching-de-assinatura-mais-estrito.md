---
id: FC2-EX-15
titulo: Matching de assinatura exige mais que uma palavra em comum
owner: dominio-financeiro
depends_on: [FC2-EX-13]
wave: extra
related_adrs: [ADR-016]
estado: backlog
---

## Contexto

O qa-revisor da FC2-EX-13 reproduziu falsos positivos em `recurring/domain/match-planned.ts`: mesma
conta, valor dentro de 10%, data até 3 dias e um único token em comum na descrição bastam para
`MATCHED` (ex. sintético: assinatura "Academia Central" com compra "LOJA CENTRAL"). A compra vira a
ocorrência da assinatura errada e desfazer a importação não separa.

## Critérios de aceitação

- Um token genérico em comum não basta: exigir merchant igual, ou similaridade maior, ou cair em
  `AMBIGUOUS` (fila de revisão).
- Compra à vista ambígua no cartão é marcada para revisão e a tool informa as candidatas.
- Excluir compra que assumiu a série recria a ocorrência do mês.
- Desfazer captura no cartão numa única transação.
- Relatório (somente leitura) de possíveis duplicatas antigas: ocorrência aguardando cobrança com
  lançamento avulso compatível na mesma conta.
