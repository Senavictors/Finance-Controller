---
id: FC2-EX-22
title: Selos de estorno e reembolso, gasto estornado e rotina de vínculo
status: completed
type: feature
owner: api-servidor
created_at: 2026-12-27
updated_at: 2026-12-27
affected_modules: [ledger, reports, budget, cards, tools, review, ui]
related_use_cases: [linkRefund, unlinkRefund, suggestRefundLinks, applyRefundLinks, listRefundTargets]
related_adrs: [ADR-018, ADR-019, ADR-025, ADR-033]
---

# FC2-EX-22 — Selos de estorno e vínculo

## Contexto

O estorno aparecia em verde com "+", como renda, e o gasto devolvido aparecia como gasto comum.

## Critérios de aceitação (pedido do dono)

- [x] Selo "Estorno" ou "Reembolso" com ícone de devolução e cor própria, na lista.
- [x] Filtro de entradas separa "Renda" de "Estornos e reembolsos"; estorno não soma como renda.
- [x] Gasto ligado mostra "Estornado" (valor riscado) ou "Estornado em parte" (quanto voltou e ficou).
- [x] Detalhe mostra o outro lado do vínculo; dá para vincular e desvincular.
- [x] Rotina sugere pares, simula antes de gravar e não liga reembolso.
- [x] Mesmo vínculo da FC2-EX-20 (`refundOfId`), sem migration.
- [x] Em lançamento conferido grava só o vínculo.
- [x] Selo "Estornado" na tela Cartões (segunda etapa).

## Registro de execução

- Regra única em `reports/domain/refund.ts`; pares em `reports/domain/refund-match.ts`; use-cases em `ledger/application/refund-links.ts`.
- Quatro tools em `tools/domains/estornos.ts` e campos novos em listar, detalhar, resumo, fluxo de caixa e revisão.
- Rota `/api/transactions/[id]/refund-link` (com sessão) e painel no detalhe do lançamento.
- Totais revistos: análise, listar e resumo deixam de contar `INCOME` vinculado como renda; Flex não abate estorno de tarifa ou juros nem abate duas vezes; "Entradas" virou "Renda" em Lançamentos, Hoje e Análise; fluxo de caixa mantém "entrou" e separa a parcela de estornos; renda MEI já exigia `refundOfId` nulo.
- O teto do estorno de cartão passa a considerar qualquer estorno já ligado à compra.
- `detalhar_lancamento.estornoDe` continua sendo o id; o objeto do gasto vai em `gastoOriginal`, para não mudar o contrato.

## Limites conhecidos

- A tela Cartões dá cor e rótulo ao estorno, mas não marca a compra como estornada.
- Reembolso é decidido pelas tags `estorno` e `pix`.
- Reduzir o valor de um gasto abaixo do já estornado não é bloqueado.
- Desconto de antecipação de parcela não tem selo nem vínculo manual.
- Ligar a um gasto fora do orçamento tira o estorno da lista padrão, como o gasto.
- Não verificado em navegador, celular nem banco real.

## Validação

- `npm run test -- --maxWorkers=4`: 274 arquivos passaram e 11 pulados; 3689 testes passaram e 104 pulados. Uma rodada anterior sem o limite teve dois erros de inicialização de worker (`Timeout starting forks runner`), sem teste falho.
- `npm run typecheck`: sem erros.
- `npm run lint`: sem erros nem avisos.
- `npm run guard:data`: 4 arquivos, 195 testes passaram.
- `format:check` e `next build` não foram rodados.

## Segunda etapa: reembolso dividido entre gastos

Pedido do dono: reembolso pode ser dividido entre vários gastos, com um valor para cada, mostrando quanto falta ligar; o lançamento continua um só e o abatimento acontece uma vez. Estorno comum segue em um gasto.

### Execução

- Tabela `refund_allocations` (commit `cd437cd`, sem mudança de schema aqui).
- Leitura única `refundParts` em `reports/domain/refund.ts`; escrita e tetos em `ledger/application/refund-links.ts` e `refund-linked.ts`.
- Totais somam por `abatementEntries` (relatórios) e `toFlexTxs` (Flex).
- Tools `vincular_estorno` e `desvincular_estorno` ampliadas; continuam 111 tools.
- Telas: partes no detalhe, "falta ligar" na linha, selo na tela Cartões.
- Fechadas as pendências: redução de valor abaixo do ligado é recusada; estorno de gasto fora do orçamento continua na lista.
- Teste antigo ajustado: ligar sem valor um reembolso que não cabe inteiro agora liga o que cabe; a recusa vale com valor informado. A lista de candidatos do reembolso inclui gasto com qualquer espaço.
- Contraste (mínimo nas superfícies de `tokens.css`): selo `--fc-info` sobre `--fc-glass` 7,27:1 (6,65:1 sobre `--fc-glass-strong`); valor riscado `--fc-text` 13,47:1 e `--fc-pend` 10,05:1. Sem token novo.

### Limites

- Não verificado em navegador, celular nem Postgres real (os repositórios Prisma só passaram por typecheck).
- Estorno de gasto fora do orçamento aparece na lista e entra no total do dia, com o gasto oculto.

### Validação

- `npm run test -- --maxWorkers=4`: 276 arquivos passaram e 11 pulados; 3738 testes passaram e 104 pulados.
- `npm run typecheck`: sem erros.
- `npm run lint`: sem erros nem avisos.
- `npm run guard:data`: 4 arquivos, 195 testes passaram.
- `next build` não foi rodado.

## Terceira etapa: um só caminho, mês do abatimento e devolução de empresa

Pedido do dono, três garantias antes de publicar.

### Execução

- Um só caminho: `assertLinkRefs` recusa `refundOfId` em lançamento com partes (cobre `setTransactionLinks`: vínculo, importação, casamento e conversão); `writeParts` já limpava o `refundOfId` na mesma transação; os tetos (`refund-linked.ts`, estorno de compra e antecipação) ignoram o `refundOfId` de quem tem partes.
- Mês do abatimento: já era o da devolução em todos os totais; nada mudou. Testes em `tools/domains/estornos-mes.test.ts`.
- Antes do vínculo, o estorno `INCOME` no cartão abate relatórios e não abate o Flex; depois de ligado, abate os dois, no mês da devolução.
- Devolução de empresa: `pixOrigin`, `suggestCompanyPairs`, `reembolsosDeEmpresa` e `origem` em `reembolsosALigar`. Testes em `ledger/application/refund-paths.test.ts`.
- A descrição original é a que a importação gravou em `rawDescription`; no conector, é o texto que o assistente enviou.

### Limites

- Não verificado em Postgres real, navegador nem com extrato real do Nubank.
- Reembolso de empresa já ligado em parte não recebe sugestão.

### Validação

- `npm run test -- --maxWorkers=4`: 278 arquivos passaram e 11 pulados; 3759 testes passaram e 104 pulados.
- `npm run typecheck`: sem erros.
- `npm run lint`: sem erros nem avisos.
- `npm run guard:data`: 4 arquivos, 195 testes passaram.
- `next build` não foi rodado.

## Parecer do QA

Veredito: APROVADO COM RESSALVAS. A1 bloqueava a publicação. Correções:

- A1: critério único `abatementCategory`; a parte ligada abate na categoria do gasto, a sobra na própria. A linha mantém a categoria própria.
- A2: aumentar estorno ligado além do que cabe no gasto é recusado.
- A3: o vínculo basta para o lançamento seguir como devolução; mudar tipo ou sentido com vínculo é recusado; a tela sempre oferece desvincular.
- A4: devolução de tarifa ou juros não entra nos relatórios por categoria e natureza nem no Flex.
- A5/A6: `estorno`+`pix` é reembolso em qualquer conta; Flex e relatórios concordam sobre a sobra.
- A7: simulação e gravação usam a mesma validação do gasto.
- A8: excluir gasto ou compra com reembolso ligado é recusado; desfazer importação mantém o gasto ligado a devolução de outro lote.
- A9: só o estornado por inteiro é riscado.
- A10: `gastoOriginal` e `estornoDeId` nas duas tools; `detalhar_lancamento.estornoDe` mantido.
- A11: Flex, renda MEI e edição usam `isDeclaredRefund`.
- Extra: descrição de `soma`; reembolso de empresa ligado em parte segue em `reembolsosALigar`.

Não verificado: navegador, celular, Postgres real (a consulta do Flex mudou e só tem teste de formato).
