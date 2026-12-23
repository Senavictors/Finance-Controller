---
estado: real
fonte: src/server/modules/imports/, scripts/import-batch.ts (task FC2-EX-01); decisão em ADR-033
ultima-revisao: FC2-EX-01 2026-12-23
---

# Importação por lote normalizado

Para quando o extrato já foi lido fora do app (pelo assistente do dono ou por um conversor local). Parsers de arquivo (PDF/OFX/CSV) continuam planejados na F4.

## Formato
```json
{
  "source": "fatura-cartao-2030-01",
  "accounts": [{ "name": "Cartão Exemplo", "type": "CREDIT_CARD", "creditLimit": 100000, "closingDay": 1, "dueDay": 10 }],
  "categories": [{ "name": "Feira", "type": "EXPENSE", "parent": "mercado" }],
  "entries": [
    { "externalId": "001", "date": "2030-01-15", "amountCents": 1250, "kind": "expense",
      "account": "Cartão Exemplo", "category": "mercado", "description": "Loja exemplo", "tags": ["credito"] }
  ]
}
```

- `kind`: `expense` (saída), `income` (renda), `refund` (estorno: abate o gasto da categoria).
- `status`: `CLEARED` (padrão), `PENDING` (a confirmar) ou `PLANNED` (previsto).
- `category`: chave ou nome; desconhecida ou ausente grava sem categoria e marca para revisão.
- Conta citada que não existe e não veio em `accounts`: nada é gravado e o retorno lista `unknownAccounts`.

## Regras
- Idempotência: `importHash = sha256(source + externalId)`, único por usuário. Reenviar não duplica.
- Cada lançamento é criado pelo ledger; falha de um vira item em `issues` e os demais entram.
- Não envie transferência entre contas próprias, pagamento de fatura nem reembolso de terceiros.
- `dryRun: true` devolve as contagens sem gravar nem criar nada.

## Script local
```bash
npm run import:batch -- private/<pasta>/lote.json --dry-run
npm run import:batch -- private/<pasta>/lote.json --zero-balances
```
O arquivo precisa estar em `private/` (fora do Git). `--zero-balances` cria um ajuste fora do orçamento que zera o saldo efetivado de cada conta do lote, porque histórico sem transferências não fecha com o banco.
