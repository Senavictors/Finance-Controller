---
id: FC2-EX-02
title: CRUD completo de todas as funções no conector MCP
status: completed
type: feature
owner: orquestrador
created_at: 2026-12-24
updated_at: 2026-12-24
affected_modules: [tools, api/mcp]
related_use_cases: [handleMcpMessage]
related_adrs: [ADR-025, ADR-033]
---

# FC2-EX-02 — CRUD completo no conector MCP

## Contexto
O dono opera o sistema pelo Claude através do conector MCP; o app é só visualização. As fases F2, F3, F4 e a parte de contas e cartões foram ao ar sem tools: o conector tinha 6.

## Objetivo
Toda função do app acessível pelo conector com leitura, criação, alteração e exclusão.

## Fora de escopo
Mudar use-cases, schema ou regra de negócio. Tools de importação de arquivo (OFX, CSV, PDF): o conector já importa por lote normalizado.

## Critérios de aceitação
- Contas, categorias, lançamentos, transferências, saldo e conferência com tools.
- Cartões: faturas, compras, parcelas, pagamento, estorno, antecipação, recálculo.
- Planejamento: recorrências, metas, orçamento e Disponível.
- Dívidas, renda, MEI, captura por texto e memória de estabelecimento.
- Escrita atrás de `MCP_WRITE_ENABLED`; exclusões marcadas como destrutivas; nenhuma regra de negócio nas tools.

## Registro de execução
### Alterações realizadas
- `src/server/modules/tools/kit.ts`: peças comuns (`defineTool`, `ToolError`, datas e dinheiro).
- `src/server/modules/tools/domains/`: `contas`, `cartoes`, `planejamento`, `dividas-renda`, cada um com `*-deps.ts` e teste (quatro agentes `api-servidor` em worktrees isolados).
- `registry.ts` junta os domínios (72 tools); `service.ts` monta as dependências no primeiro uso.
- Após o QA: data inexistente recusada no `kit.ts`; falha inesperada registrada no log sem mensagem nem argumentos; descrições de `criar_lancamento`, `atualizar_lancamento` e `excluir_lancamento` orientam os casos de risco.

### Decisões
- Dependências por domínio dentro de `ToolDeps.dominios`, opcionais no tipo para os testes do servidor MCP não precisarem montar tudo.
- Regra permanente: nenhuma função nova é concluída sem as tools correspondentes.

### Divergências
- Os commits dos agentes saíram com trailer de coautoria diferente do padrão do projeto.
- `dividas-renda-deps.ts` importa `deriveView` de `src/components/capture/capture-state.ts` (servidor importando de componentes).

### Pendências
- Chave de idempotência em compra no cartão, pagamento de fatura, estorno, empréstimo, regra de renda, recorrência, meta e aporte.
- `atualizar_lancamento` aceita mudar o valor de um ajuste de saldo e pode inverter o sinal; `excluir_lancamento` aceita id de parcela de cartão e de pagamento de fatura.
- Lançamento com data futura sem `status` entra como efetivado.
- Desfazer pagamento de fatura, excluir categoria e excluir regra de renda de forma definitiva não têm use-case.
- Mover `deriveView` para o módulo `capture`.
- ADR-033 segue como proposto e descreve 6 tools; precisa de errata para a superfície ampliada.

## Validação
- `npx tsc --noEmit`, `npx eslint src/server/modules/tools`, `npx vitest run src/server/modules/tools`: sem erros.
- `qa-revisor`: aprovado com ressalvas, sem bloqueante; as ressalvas estão nas pendências acima ou foram corrigidas.
- Execução real contra o banco local, pelo endpoint `/api/mcp` do build de produção: `tools/list` com 72 tools; leituras sem parâmetro obrigatório responderam; ciclo de escrita com dados sintéticos (conta, lançamento, transferência, conferência, meta, recorrência, linha de orçamento, captura por texto, compra parcelada, fatura, pagamento, empréstimo) com 44 chamadas bem-sucedidas.
- Não testado contra banco: estorno, antecipação de parcelas, mover lançamento de fatura, pagar parcela de empréstimo, regras de renda, MEI e converter desejo em compra.
