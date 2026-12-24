---
estado: real
fonte: src/app/api/merchants/memory/route.ts
ultima-revisao: FC2-F2-02 2026-12-23
---

# GET /api/merchants/memory

## Propósito
Entrega a memória de merchants para o cliente montar as sugestões da captura com `enrichDraft`, sem ida ao servidor a cada tecla.

## Autenticação e autorização
Sessão por cookie (`requireAuth`). Toda consulta filtra por `userId`.

## Idempotência
Somente leitura.

## Request
Sem parâmetros. "Hoje" é o dia em `America/Sao_Paulo`.

## Response
`200`: `{ merchants: MerchantMemory[], recent: RecentMerchant[] }` (tipos em `src/server/modules/merchants/domain/types.ts`). Valores em centavos, datas `AAAA-MM-DD`.

## Erros
`401 UNAUTHORIZED`; `500 INTERNAL` sem detalhes.

## Efeitos colaterais
Nenhum.

## Limites
Até 300 merchants e 8 recentes. Regras em [`../domain/merchants.md`](../domain/merchants.md).
