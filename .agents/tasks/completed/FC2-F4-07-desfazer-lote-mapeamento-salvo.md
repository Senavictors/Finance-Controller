---
id: FC2-F4-07
title: Desfazer lote, mapeamento de CSV salvo e calibração dos PDFs
status: completed
type: feature
phase: F4
wave: 4
owner: ia-integracoes
depends_on: [FC2-F4-01, FC2-F4-02, FC2-F4-06]
created_at: 2026-12-23
updated_at: 2026-12-24
affected_modules: [imports, ledger, ui]
related_use_cases: []
related_adrs: [ADR-023, ADR-033]
---

# FC2-F4-07 — Desfazer lote, mapeamento de CSV salvo e calibração dos PDFs

## Contexto
As tasks FC2-F4-01, FC2-F4-02 e FC2-F4-06 foram entregues em cima do use-case `importEntries` (ADR-033), sem migration. Ficou de fora o que dependia de schema novo, de outras tasks ou de arquivos reais. Esta task reúne esses restos para não se perderem.

## Objetivo
1. **Desfazer importação**: apagar, pelo ledger, os lançamentos de um lote que ainda estão `NEEDS_REVIEW` e sem `userLocked`; lote passa a `UNDONE`; a tela mostra quantos foram mantidos. Hoje o histórico só lista.
2. **Mapeamento de CSV salvo por conta**: exige o modelo `ImportMapping`, que não existe no schema. Precisa de migration pelo papel `dados-prisma`. Hoje o mapeamento é enviado a cada importação.
3. **Estorno de cartão importado fora da fatura**: `importEntries` grava estorno como `ADJUSTMENT`, que `cards/application/sync-card-statuses.ts` não vincula a fatura; o total da fatura no app fica maior que o real. Corrigir no módulo de cartões ou no tipo gravado (coordenar com quem cuida de `cards`).
4. **Calibração dos parsers de PDF** com documentos reais em `private/` (nunca versionados): só o extrato Nubank foi conferido com um documento real (2026-12-23); fatura Nubank, extrato Itaú e fatura Itaú seguem só a especificação. Todos estão marcados como experimentais na tela e em `docs/integrations/importacao-pdf.md`. Ajustes voltam como correção das fixtures sintéticas. Incluir um PDF protegido por senha de verdade (hoje só há teste com simulação).
5. **Transferência entre contas próprias descrita só pelo nome do titular**: não é reconhecida por `domain/file/classify.ts` e entra como gasto ou renda. Resolver junto com a FC2-F4-04 (casamento de transferências), talvez com o nome do dono vindo de configuração, nunca do código.
6. **Lote acima de 2000 lançamentos**: `importEntries` recusa (`IMPORT_TOO_LARGE`); dividir em partes na camada de aplicação se aparecer arquivo desse tamanho.
7. **Ajustes menores do QA**: voltar ao mapeador quando o mapeamento resulta em `NO_ROWS` e anunciar o erro local do mapeador em `aria-live`; permitir corrigir o sinal quando `SIGN_INVERTED` errar (hoje só dá para não importar; empate entre compras positivas e negativas não inverte); recusar OFX de cartão em conta corrente; resolver a conta por id dentro de `importEntries`.
8. **Limite de envios por minuto** na rota `POST /api/imports` (a task original pedia 10 por minuto; o limitador existente é específico do login).

## Fora de escopo
Matching com lançamentos previstos e pagamento de fatura (FC2-F4-04), Inbox (FC2-F4-05), regras e merchants (FC2-F4-03).

## Critérios de aceitação
- [x] CA-01: Desfazer remove só os pendentes do lote e informa os mantidos; só vale para lote `PROCESSED`.
- [x] CA-02: Mapeamento salvo faz o próximo CSV da mesma conta pular o mapeador.
- [ ] CA-03: Estorno importado em conta de cartão abate o total da fatura do ciclo.
- [ ] CA-04: Os quatro PDFs reais do dono importam com avisos vazios e totais batendo, ou as diferenças viram fixtures sintéticas e correções; o aviso "experimental" só sai da tela depois disso.
- [ ] CA-05: `npm run lint`, `npm test`, `npm run guard:data` e `npx next build` passam.

## Registro de execução
### Alterações realizadas
Listar e desfazer lotes, mapeamento de CSV salvo por conta, aviso de arquivo já importado, tools de importação, rotas e tela. O matching pós-gravação passou a preencher `merge_log`, `merged_manual_count` e `ambiguous_count`.
### Arquivos principais
`imports/application/{undo-batch,csv-mappings,import-file,import-entries}.ts`, `imports/domain/{undo,file/header-signature}.ts`, `imports/infra/prisma-import-history-repository.ts`, `tools/domains/importacao*.ts`, `app/api/imports/{[id]/undo,mappings/[accountId]}`, `components/importar/import-history.tsx`.
### Decisões
- Apaga o que não foi alterado, conciliado, pareado, absorvido ou vinculado, mesmo já revisado (o pedido da execução substitui o "só NEEDS_REVIEW" do CA-01).
- Absorção por previsto: `merge_log`, origem diferente de `IMPORT` ou criação anterior ao lote; o item é recusado, não revertido.
- O mapeamento guarda `headerSignature` dentro do JSON para não ser reaplicado a outro leiaute.
### Divergências
Salvar mapeamento não tem tool: só acontece ao confirmar um CSV pela tela.
### Pendências
Itens 3 a 8 do objetivo e os achados de QA abaixo (exceto o aviso de reimportação) seguem abertos; CA-03 e CA-04 não atendidos. Calibração dos PDFs depende de arquivos reais. Ligar `IMPORTACAO_TOOLS` em `tools/registry.ts` e `service.ts`. Sem verificação visual nem teste contra Postgres do repositório novo.

## Validação
2026-12-24: `npx tsc --noEmit -p .`, `npx eslint src`, `npx vitest run` (imports, tools, mais, rules, components/importar) e `npm run guard:data`. `next build` e `npm test` completo não rodados.

## Handoff

## Achados da terceira revisão de QA (2026-12-23) ainda abertos
- CSV curto com vírgula ou tabulação e preâmbulo: o separador não é detectado e o mapeador mostra uma coluna só (`detectDelimiter` deve ignorar as linhas iniciais sem separador).
- Ciclo de fatura com fechamento nos dias 29 a 31: o começo calculado do ciclo pode errar em até 3 dias; usar o dia de fechamento da conta e o ciclo de `cards`.
- Fatura Nubank sem a linha de período fica sem ciclo, e a parcela fica na data da compra sem aviso.
- Aviso de "arquivo já importado" (CA-04 da FC2-F4-06) não existe; hoje o reenvio aparece só como "já existentes".
- O mesmo período importado em dois formatos (PDF e CSV) duplica, porque a chave usa a descrição.
- Verificação visual da tela em 390×844 e no desktop (o worktree da entrega não tinha `.env`).
