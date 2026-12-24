---
estado: real
fonte: src/server/modules/merchants/ (task FC2-F2-02)
ultima-revisao: FC2-F2-02 2026-12-23
---

# Memória de merchant

Camada 2 da categorização (ADR-024): aprende com o próprio uso qual categoria e conta cada estabelecimento costuma ter. A memória é um **cache recalculado a partir do ledger**: recalcular é idempotente, e editar ou apagar um lançamento é corrigido no próximo recálculo.

## Chave (`normalizeMerchantKey`)
Parte de `merchantName` (ver [`reports.md`](reports.md): prefixos de banco e gateway, marcas) e acrescenta: meio de pagamento solto no início (`pix`, `compra`, `pgto`, `debito`, `credito`, `pag`), sufixo de domínio, pontuação, número de filial no fim, stopwords (`de`, `da`, `do`, `dos`, `das`, `e`), sem acento, minúsculas, até 2 palavras significativas. Chave vazia significa "sem merchant".

## O que ensina
`EXPENSE`/`INCOME` com categoria, não `PLANNED`, sem estorno (`refundOfId` ou tag `estorno`) e sem data futura. Parcelas da mesma compra contam **uma vez**, na data da compra.

- `recentCategoryIds`: as 3 últimas, mais recente primeiro.
- `defaultCategoryId`: promovida quando as 3 coincidem; senão nulo.
- `defaultAccountId`: conta mais usada em 90 dias (empate: a mais recente), sem contas arquivadas.

## Sugestões (`enrichDraft`)
| Situação | Principal | Confiança | Alternativas |
| --- | --- | --- | --- |
| default promovido ou 3 recentes iguais | `MERCHANT_DEFAULT` | 0,90 | outras recentes |
| 1 ou 2 recentes iguais | `MERCHANT_RECENT` | 0,55 | nenhuma |
| recentes divergentes, sem default | nenhuma | - | até 2 recentes, 0,55 |

- Só categorias presentes em `categories` e do tipo do lançamento. Estorno e transferência não recebem categoria.
- Conta só é sugerida se `draft.account` é nulo: mais usada do merchant em 90 dias, senão `recentAccountId`. A sugestão vai em `accountSuggestion`; o Draft não é alterado.
- A escolha explícita do usuário (`userLocked`) é gravada pelo ledger e nunca é sobrescrita por este módulo, que não escreve em lançamentos.

## Recentes (`listMerchantMemory`)
`merchants`: até 300, do uso mais recente. `recent`: até 8 dos últimos 60 dias, por frequência e depois recência, com o último valor (total, em compra parcelada).

## Uso por outros módulos
- Puro (cliente ou servidor): `@/server/modules/merchants` (`enrichDraft`, `normalizeMerchantKey`, tipos).
- Servidor: `getMerchantsService()` de `@/server/modules/merchants/service`. Ao gravar um lançamento: `resolveMerchant` para obter o `merchantId`, gravar pelo ledger e então `refreshMerchantMemory`. Ao editar ou apagar: `refreshMerchantMemory` do merchant anterior e do novo.
- `categories` e `recentAccountId` são fornecidos pelo chamador (passe só categorias e contas ativas).

## Quem recalcula hoje

- Captura (`createFromDraft` e `undoCapture`, FC2-F2-03): resolve o estabelecimento antes de gravar e recalcula depois.
- `PATCH` e `DELETE /api/transactions/[id]` (tela Lançamentos): recalculam o estabelecimento do lançamento depois da mutação. Falha no recálculo é registrada e não desfaz a edição.
- Importação em lote e compras criadas pela aba Cartões ainda não gravam `merchantId`: a memória aprende só pelos lançamentos da captura.
