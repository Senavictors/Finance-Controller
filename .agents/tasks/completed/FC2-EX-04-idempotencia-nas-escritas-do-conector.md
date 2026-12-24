---
id: FC2-EX-04
title: Idempotência por clientRequestId nas escritas do conector
status: completed
type: feature
owner: api-servidor
created_at: 2026-12-24
updated_at: 2026-12-24
affected_modules: [tools, idempotency]
related_use_cases: [runOnce]
related_adrs: [ADR-025, ADR-033]
---

# FC2-EX-04 — Idempotência nas escritas do conector

## Contexto
O dono opera o sistema pelo Claude. Quando uma chamada dá timeout ou erro de rede, o agente repete, e várias escritas duplicavam (pendência do FC2-EX-02).

## Objetivo
Repetir uma escrita com o mesmo `clientRequestId` não duplica e devolve o resultado original.

## Fora de escopo
Schema (a tabela `IdempotencyKey` veio da EX-03), regra de negócio dos use-cases, `registry.ts`, `service.ts`, tools de conciliação e relatórios.

## Critérios de aceitação
- Módulo `idempotency` com porta, repositório Prisma e em memória; testes de repetição, falha e corrida.
- 13 tools com `clientRequestId` opcional e descrição que recomenda o uso; sem ele o comportamento não muda.
- Repetição devolve o registro original com `jaExistia: true`.

## Registro de execução
### Alterações realizadas
- `src/server/modules/idempotency/`: `runOnce(userId, scope, key, action)`, repositórios e testes.
- `src/server/modules/tools/kit.ts`: `operationKey`, `RETRY_HINT` e o invólucro `once`.
- Domínios `cartoes`, `dividas-renda`, `planejamento`, `contas`, `regras`: campo novo, chamada de escrita envolvida por `once` (scope = nome da tool); `runOnce` injetado nos `*-deps.ts`.
- `docs/integrations/mcp.md`: seção de cuidados conhecidos.

### Decisões
- `resultId` guarda o retorno do use-case serializado em JSON (datas marcadas), não só um id: várias operações não têm um id único que permita reconstruir a resposta (aporte, antecipação, pagamento).
- Só a chamada de escrita fica dentro do `runOnce`: erro na formatação da resposta não libera a chave.
- Se a ação gravou e o registro do resultado falhar, a reserva permanece (preferir recusar a duplicar).
- Reserva sem resultado não expira sozinha.

### Divergências
- Nenhuma em relação ao pedido além do conteúdo de `resultId` descrito acima.

### Pendências
- A repetição não compara os argumentos: reutilizar um `clientRequestId` em outra operação da mesma tool devolve o resultado antigo.
- Use-cases com mais de um passo de escrita (recorrência, regra de renda) podem gravar parte e falhar; a chave é liberada.
- `idempotency_keys` não tem limpeza periódica.

## Validação
- `npx tsc --noEmit -p .`, `npx eslint src/server`, `npx vitest run src/server/modules/tools src/server/modules/idempotency`, `npm run guard:data`: sem erros.
- Repositório Prisma não testado contra banco.
