---
id: FC2-EX-14
title: Cobertura completa de lançamentos, contas, recorrências e importação por arquivo no conector
status: completed
type: feature
owner: api-servidor
created_at: 2026-12-24
updated_at: 2026-12-24
affected_modules: [tools, imports, ledger]
related_use_cases: [updateTransaction, importFile, runDailyJob, reorderAccounts]
related_adrs: [ADR-025, ADR-033]
---

# FC2-EX-14 (parte B) — Escritas e lançamentos no conector

## Contexto
O dono opera o sistema pelo conector; o app web é só visualização. Telas e rotas aceitavam operações e campos que as tools não expunham.

## Objetivo
Toda escrita e todo campo de lançamentos, contas, recorrências e importação por arquivo disponível por tool.

## Fora de escopo
Regra de negócio nova, regras de matching, telas, schema do banco, PDF protegido por senha (decisão pendente do dono) e `docs/integrations/mcp.md` (consolidado pelo orquestrador).

## Critérios de aceitação
- Tools novas: `detalhar_lancamento`, `reordenar_contas`, `executar_rotina_de_recorrencias`, `importar_arquivo`.
- Campos e filtros das rotas presentes nas tools existentes; mudanças só aditivas.
- Edição e exclusão de lançamento recalculam a memória do estabelecimento, como a rota.

## Registro de execução
### Alterações realizadas
- `tools/ledger-mutations.ts`: edição e exclusão com o recálculo do estabelecimento, usadas por `service.ts` e `contas-deps.ts`.
- `tools/registry.ts`, `domains/{contas,cartoes,planejamento,importacao}.ts` e respectivos `*-deps.ts`: tools e campos novos.
- `imports/application/import-file.ts`: opção aditiva `saveMapping` (padrão mantém o comportamento).
- `ledger/index.ts`: exporta `isReservedTag`.

### Decisões
- `importar_arquivo` limita o arquivo a 3 MB (o corpo do MCP é de 4 MB e o base64 cresce um terço).
- Tag reservada continua ignorada pelo ledger; a tool passa a avisar.
- A rotina de recorrências roda só para o usuário do conector.

### Divergências
- Nenhuma em relação ao pedido.

### Pendências
- Deduplicação comum entre `importar_lancamentos` e `importar_arquivo`: resolvida no complemento abaixo.
- `criar_lancamento` continua recusando cartão, inclusive tarifa e juros, que a rota aceita.
- Trocar o estabelecimento de um lançamento não recalcula a memória do anterior (igual à rota).
- PDF com senha só pela tela.

## Validação
- `npm run typecheck`, `npm run lint`, `npm run guard:data`: sem erros.
- `npx vitest run` de tools, ledger, imports, accounts e recurring: 873 passaram, 61 ignorados (integração sem banco).
- Sem `next build` e sem execução contra banco real.

## Complemento (2026-12-26): condições do dono

### Alterações realizadas
- `importar_arquivo`: duplicados reconhecidos entre caminhos (`imports/domain/duplicates.ts`, porta `listEntries`), lista de duplicados e possíveis duplicados na prévia; CPF, conta e cartão removidos da amostra de CSV. Vale também para a tela Importar.
- Trava de conferidos: `postedDate` saiu dos campos editáveis de lançamento conciliado (vale para tela, rota e tools).
- Sem campo de senha; PDF protegido responde apenas para usar a tela.
- Mensagem de recusa em cartão diz qual tool usar; criada a FC2-EX-18.
- `usado` do cartão passou a ser o valor real acima do limite (commit próprio).
- `docs/integrations/mcp.md` consolidado (106 tools).

### Pendências
- Criado à mão com descrição diferente não é descartado, só apontado em `possiveisDuplicados`.
- `importar_lancamentos` não compara o conteúdo com o criado à mão, só com o vindo de arquivo.
- Não existe trava por período conferido.
- Reenviar arquivo idêntico reaproveita o lote: desfazer esse id apaga o que a primeira importação gravou.

### Validação
- `npx tsc --noEmit -p .`, `npm run lint`, `npm test` e `npm run guard:data`: sem erros (3483 testes passaram, 104 ignorados por falta de banco; guard 195). Sem `next build`, sem banco real.
