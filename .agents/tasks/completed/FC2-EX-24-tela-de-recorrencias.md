---
id: FC2-EX-24
title: Tela de recorrências, com resumo, peso por mês e sugestões
status: completed
type: feature
owner: dominio-financeiro
created_at: 2026-12-28
updated_at: 2026-12-28
affected_modules: [recurring]
related_use_cases: [suggestRecurrences, dismissSuggestion, undoDismissal, listDismissedSuggestions, recurrenceHealth, recurrenceOverview]
related_adrs: [ADR-020, ADR-021, ADR-025, ADR-028]
---

# FC2-EX-24 — Tela de recorrências

Três partes: 1) motor e casos de uso (esta, feita); 2) tools do conector e rota; 3) tela.

## Pedido do dono

Tela Planejar > Recorrências com quatro blocos (1 resumo do ciclo; 2 lista por recorrência; 3 peso por mês; 4 sugestões detectadas) e as parcelas de cartão só exibidas (não criar recorrência para elas). Ajustes:

1. Critério de detecção: pelo menos 3 ocorrências em 4 meses seguidos, com valor até 15% e dia até 3 dias de diferença (o dia vale também na virada do mês). Assim um mês que falhou não esconde a conta.
2. Agrupamento: por estabelecimento E faixa de valor, não só pela descrição. Um mesmo estabelecimento pode reunir várias assinaturas, e uma operadora pode ter duas linhas. A limpeza também precisa unir as variações do mesmo favorecido, como o nome sozinho e "Pagamento de boleto efetuado - nome".
3. Ruído: ignore IOF, juros, multas, tarifas, estornos, transferências, pagamentos de fatura e ajustes. Ignore também grupos com várias cobranças por mês, como corridas e mercado.
4. Sem repetir: não sugira o que já é recorrência ativa, dívida, parcela ou previsto. Compare por conta, valor e dia, porque o nome cadastrado pode ser diferente da descrição do banco.
5. Dispensar: poder dispensar uma sugestão e ela não voltar, na tela e pelo conector. Se isso exigir uma tabela nova, mostrar a migração ao dono antes.
6. Parou ou mudou de valor:
   - Avise "parou" só depois de passar a data prevista mais a tolerância, e trate as anuais pelo ciclo anual.
   - Se a conta ainda não tem lançamentos importados até essa data, diga "sem dados", não "parou".
   - Na mudança de valor, mostre o antigo e o novo. Nada é alterado sem o dono aprovar.
7. Dívidas e repasses: mostre também as parcelas dos empréstimos, vindas do cadastro de dívidas. As transferências de reembolso (parcelas que o dono paga a outra pessoa) ficam numa linha separada, "Repasses", fora do total de gastos, porque a compra já foi contada. Inclua as que são só previstos avulsos, sem recorrência.
8. Totais: não some o pagamento da fatura junto com as assinaturas e parcelas que estão dentro dela. Rendas ficam fora. O resumo usa o mesmo ciclo do Planejar, e os números da tela e de `resumo_das_recorrencias` saem do mesmo cálculo.
9. Peso por mês: próximos 12 meses, com fixas, parcelas e empréstimos separados. As anuais aparecem só no mês em que vencem. Mostre em qual mês cada parcela acaba e quanto libera.
10. Celular primeiro (da tela; no motor, o resumo traz "o que falta pagar" e a contagem de sugestões).

## Critérios de aceitação (parte 1)

- [x] Detecção mensal (3 em 4, 15%, 3 dias, virada de mês) e anual, com ruído fora.
- [x] Sem repetir: série, dívida, parcela de cartão e previsto, com o motivo em `jaCadastradas`.
- [x] Dispensa e desfazer, sem tabela nova (tabela `Memory`, só hashes e datas).
- [x] Em dia, parou, sem dados e mudou de valor, sem escrita.
- [x] Resumo do ciclo e peso por mês num cálculo só.
- [x] Parte 2: tools do conector e rota.
- [x] Parte 3: tela (verificada em navegador pelo orquestrador em 390 px e 1440 px: sem estouro, alvos >= 44 px, sem erro de console).

## Critérios escolhidos

- **Entra na detecção**: só `EXPENSE` efetivado (não `PLANNED`) e com data até hoje. Saem: texto com IOF, juros, encargos, multa, mora, tarifa, anuidade, estorno, ajuste, pagamento de fatura ou transferência entre contas próprias; aporte em meta; gasto devolvido por inteiro. Pix a terceiro gravado como `EXPENSE` continua candidato (aluguel, por exemplo).
- **Favorecido**: `rawDescription` (ou `description`), sem o começo do banco, pela mesma chave de estabelecimento do app (2 palavras significativas).
- **Faixa de valor**: dentro de conta + favorecido, cada faixa vai do menor valor até 15% acima dele.
- **Chave estável**: sha256 (32 hex) de conta + favorecido + `floor(ln(valor em centavos) / ln(1,15))` da cobrança mais antiga da faixa. A dispensa grava também a chave do valor típico e do último; a sugestão fica fora se qualquer uma bater.
- **Mensal**: janela de 4 meses terminando no último mês com dados da conta ou no anterior. Cada cobrança pertence ao mês da âncora mais próxima (dia 31 cobrado em 01/03 é de fevereiro). Mediana de cobranças por mês acima de 1 descarta.
- **Anual**: 2 ou mais cobranças seguidas da faixa separadas por um ano (até 3 dias), a última há no máximo 369 dias dos dados da conta.
- **Sem repetir**: conta, valor até 15% e dia até 3 (circular). Cada cadastro cobre uma sugestão. Vínculo gravado na cobrança (série, dívida, parcela) decide antes. Empréstimo sem conta vale para qualquer conta. Previsto avulso: de 45 dias atrás a 62 à frente; além disso, só cobre anual do mesmo mês.
- **Saúde**: avalia a última ocorrência com `data + dayTolerance < hoje`. Casada: lançamento real ligado à série (previsto promovido sem cobrança não conta) ou, sem vínculo, gasto da conta perto da data com o mesmo valor ou o mesmo favorecido. `sem-dados`: a conta não tem lançamento real com data >= prevista + tolerância. `mudou-de-valor`: última casada fora de `amountTolerancePct`.
- **Ciclo**: `getBudgetCycle` do módulo `budget`, por porta.
- **Fixas**: séries `BILL` e `SUBSCRIPTION` ativas, sem `loanId`, fora as que são fatura de cartão. **Empréstimos**: cadastro de dívidas, mais séries `LOAN_INSTALLMENT` sem dívida. **Parcelas**: compras em 2x ou mais, pela data de cada parcela.
- **Situação**: fora do cartão, `paga` é lançamento real; no cartão, é fatura quitada. `atrasada`: vencida além da tolerância (empréstimo: sem tolerância; fatura: após o vencimento).
- **Repasses**: perna de saída `TRANSFER` cujo destino não é cartão, poupança, investimento nem conta de meta, sem origem em conta de meta, sem tag `meta:` e sem aporte. Entra: ocorrência de série `TRANSFER` ativa; previsto `PLANNED`; efetivado só se repetir origem, destino e valor (15%) de um previsto aberto ou de série `TRANSFER` ativa. Fora de `totalDeGastos` e do peso por mês.

### Ambiguidade dos repasses

No modelo, toda transferência é um par entre duas contas do cadastro (`createTransfer`), inclusive os previstos, que nascem fora do orçamento e sem categoria. Não há campo que diga que o destino é de outra pessoa. O critério acima é por exclusão. Efeitos: um previsto entre duas contas correntes próprias aparece em Repasses (fora dos totais); um avulso confirmado sem previsto irmão em aberto (em geral a última parcela) sai da lista. Marcar as contas de repasse resolveria, mas pede decisão do dono.

## Contrato para as partes 2 e 3

Importar de `@/server/modules/recurring`; as dependências reais vêm de `getRecurrenceInsightDeps()` em `@/server/modules/recurring/infra/insight-deps`. Valores em centavos, positivos; datas `AAAA-MM-DD`. `today` é opcional (padrão: hoje em `America/Sao_Paulo`).

```ts
suggestRecurrences(userId, deps, { today? }): Promise<SuggestRecurrencesResult>
dismissSuggestion(userId, { chave }, deps, { today? }): Promise<{ chave: string; dismissedAt: string }>
  // RecurringError RECURRING_SUGGESTION_NOT_FOUND (NOT_FOUND); repetir devolve a mesma dispensa
undoDismissal(userId, { chave }, deps): Promise<{ removed: boolean }>
listDismissedSuggestions(userId, deps, { today? }): Promise<DismissedSuggestion[]>
recurrenceHealth(userId, deps, { today? }): Promise<RecurrenceHealthResult>
recurrenceOverview(userId, deps, { today? }): Promise<RecurrenceOverviewResult>

interface SuggestionView {
  chave: string; chaves: string[]; nome: string
  contaId: string; conta: string; estabelecimentoId: string | null
  valorTipicoCents: number; diaTipico: number
  periodicidade: 'mensal' | 'anual'; mesAnual: number | null
  ocorrencias: { id: string; data: string; valorCents: number }[]
  categoriaId: string | null; categoria: string | null
  vinculos: { seriesIds: string[]; emprestimo: boolean; parcelaDeCartao: boolean }
}
interface SuggestRecurrencesResult {
  hoje: string
  sugestoes: SuggestionView[]
  jaCadastradas: (SuggestionView & {
    casouCom: { motivo: 'serie' | 'divida' | 'parcela-de-cartao' | 'previsto'; id: string; nome: string }
  })[]
  dispensadas: number
}
interface DismissedSuggestion { chave: string; dismissedAt: string; sugestao: SuggestionView | null }

interface RecurrenceHealthResult {
  hoje: string
  recorrencias: {
    serieId: string; nome: string; tipo: SeriesKind; contaId: string; conta: string
    periodicidade: 'mensal' | 'anual' | 'outra'
    situacao: 'em-dia' | 'parou' | 'sem-dados' | 'mudou-de-valor'
    valorCadastradoCents: number
    dataPrevista: string | null
    ultimaOcorrencia: { transacaoId: string; data: string; valorCents: number } | null
    mudanca: { antigoCents: number; novoCents: number } | null
    dadosAte: string | null
  }[]
}

interface OverviewItem {
  id: string; grupo: 'fixas' | 'parcelasDeCartao' | 'emprestimos' | 'repasses'
  nome: string; valorCents: number; data: string
  contaId: string | null; conta: string | null
  situacao: 'paga' | 'prevista' | 'atrasada'
  serieId: string | null; transacaoId: string | null
  parcela: { numero: number; total: number | null; mesFinal: string | null } | null
}
type OverviewGroup = { totalCents: number; pagoCents: number; faltaCents: number; itens: OverviewItem[] }
interface RecurrenceOverviewResult {
  hoje: string
  ciclo: { inicio: string; fim: string }
  fixas: OverviewGroup; parcelasDeCartao: OverviewGroup; emprestimos: OverviewGroup; repasses: OverviewGroup
  totalDeGastos: { totalCents: number; pagoCents: number; faltaCents: number }
  atrasadosAnteriores: { totalCents: number; itens: OverviewItem[] } // fora dos totais; sem cartão e repasses
  pesoPorMes: { mes: string; fixasCents: number; parcelasCents: number; emprestimosCents: number; totalCents: number }[] // 12
  terminos: { tipo: 'parcela' | 'emprestimo'; id: string; nome: string; mesFinal: string; liberaPorMesCents: number; parcelasRestantes: number }[]
  oQueFaltaPagarCents: number
  sugestoesCount: number
}
```

Exemplo sintético (resumo, abreviado):

```json
{
  "hoje": "2026-12-20",
  "ciclo": { "inicio": "2026-12-01", "fim": "2026-12-31" },
  "fixas": {
    "totalCents": 4000, "pagoCents": 0, "faltaCents": 4000,
    "itens": [{
      "id": "serie:sintetico-1:sintetico-t1", "grupo": "fixas", "nome": "SINTETICO assinatura",
      "valorCents": 4000, "data": "2026-12-10", "contaId": "sintetico-cartao", "conta": "SINTETICO cartao",
      "situacao": "prevista", "serieId": "sintetico-1", "transacaoId": "sintetico-t1", "parcela": null
    }]
  },
  "totalDeGastos": { "totalCents": 66000, "pagoCents": 50000, "faltaCents": 16000 },
  "atrasadosAnteriores": { "totalCents": 0, "itens": [] },
  "pesoPorMes": [{ "mes": "2026-12", "fixasCents": 4000, "parcelasCents": 12000, "emprestimosCents": 50000, "totalCents": 66000 }],
  "terminos": [{ "tipo": "parcela", "id": "sintetico-compra", "nome": "SINTETICO loja", "mesFinal": "2027-01", "liberaPorMesCents": 12000, "parcelasRestantes": 2 }],
  "oQueFaltaPagarCents": 16000,
  "sugestoesCount": 0
}
```

Notas para as partes 2 e 3:

- O resumo não traz a situação por série (parou, mudou): a lista do bloco 2 junta `recurrenceHealth` por `serieId`.
- A tela e `resumo_das_recorrencias` devem chamar `recurrenceOverview` sem refazer somas.
- Aceitar uma sugestão é `createSeries` (com `dayOfMonth = diaTipico`), só com aprovação do dono.
- Mudar o valor de uma série é `updateSeries`, também só com aprovação.

## Execução (parte 1)

- Domínio: `recurrence-data`, `recurrence-calendar`, `detect-recurrences`, `known-commitments`, `series-health`, `cycle-overview`.
- Aplicação: `insight-ports`, `suggest-recurrences`, `dismiss-suggestion`, `recurrence-health`, `recurrence-overview`.
- Infra: `prisma-recurrence-reader`, `prisma-dismissal-repository`, `insight-deps`.
- Novo código de erro `RECURRING_SUGGESTION_NOT_FOUND`.
- O teste que garante quem acessa a tabela `Memory` passou a listar também o repositório das dispensas.
- `prisma/`, telas, tools, rotas e cálculos existentes não mudaram.

## Limites conhecidos

- Duas linhas com o mesmo valor no mesmo favorecido contam como várias cobranças por mês e não são sugeridas (regra 3).
- O favorecido usa 2 palavras: nomes que só diferem depois delas se juntam (as faixas de valor ainda separam).
- DAS e séries `TAX` não estão em nenhum grupo do resumo (o pedido lista só `BILL` e `SUBSCRIPTION` como fixas).
- Os leitores Prisma não têm teste de integração com banco.

## Validação

- `npm run lint`: sem erros.
- `npm run typecheck`: sem erros.
- `npm test -- --maxWorkers=4`: 282 arquivos passaram e 11 foram pulados; 3888 testes passaram e 104 foram pulados.
- `npm run guard:data`: 4 arquivos, 195 testes, tudo passou.
- `prettier --check` nos arquivos desta task: sem avisos (o `format:check` geral acusa 20 arquivos no checkout Windows; ver dívida de CRLF no contexto).

## Parte 2

Feita em 2026-12-28 (papel `api-servidor`). Domínio, casos de uso, `prisma/`, telas e ADRs não mudaram.

- Tools em `tools/domains/recorrencias.ts` (+ `recorrencias-deps.ts`), registradas como domínio `recorrencias`. O conector passa a 115 tools (47 de leitura, 68 de escrita).
- Rotas finas em `recurring/http/insight-route.ts`: `GET /api/recurring/insights` e `POST`/`DELETE /api/recurring/suggestions/dismissal`. Só sessão; o token do conector não vale.

### Saída das tools (valores em reais, sem sufixo `Cents`)

- `sugerir_recorrencias`: `{ hoje, sugestoes[], jaCadastradas[], dispensadas[] }`. Sugestão: `chave, nome, conta, estabelecimentoId, categoria, valorTipico, diaTipico, periodicidade, mesAnual, ocorrencias[{ id, data, valor }], vinculos`; `jaCadastradas` acrescenta `casouCom { motivo, id, nome }`; `dispensadas[]`: `{ chave, dispensadaEm, sugestao | null }` (lista, não a contagem do caso de uso).
- `resumo_das_recorrencias`: `{ hoje, ciclo, fixas, parcelasDeCartao, emprestimos, repasses, totalDeGastos { total, pago, falta }, oQueFaltaPagar, atrasadosAnteriores { total, itens }, pesoPorMes[{ mes, fixas, parcelas, emprestimos, total }], terminos[{ tipo, id, nome, mesFinal, liberaPorMes, parcelasRestantes }], quantidadeDeSugestoes, saudeDasRecorrencias[] }`. Grupo: `{ total, pago, falta, itens }`; item com os campos de `OverviewItem`, `valor` e, se tem `serieId`, `saude`. `saudeDasRecorrencias[]`: `serieId, nome, tipo, conta, periodicidade, situacao, valorCadastrado, dataPrevista, ultimaOcorrencia { transacaoId, data, valor }, mudanca { valorAntigo, valorNovo }, dadosAte`.
- `dispensar_sugestao_de_recorrencia { chave }`: `{ chave, dispensadaEm }`. `desfazer_dispensa_de_recorrencia { chave }`: `{ ok, chave }`. Chave desconhecida é erro nas duas.

### Rotas

- `GET /api/recurring/insights`: `{ overview: RecurrenceOverviewResult, health: RecurrenceHealthResult, suggestions: SuggestRecurrencesResult }` (centavos, `Cache-Control: no-store`).
- `POST .../dismissal { chave }`: `{ chave, dismissedAt }`. `DELETE .../dismissal { chave }` (no corpo): `{ removed: true }`. 404 chave desconhecida, 400 corpo inválido, 401 sem sessão.

### Para a parte 3 e o dono do domínio

- A rota não devolve a lista das dispensadas (só a contagem em `suggestions.dispensadas`). Para a tela oferecer "desfazer" depois de recarregar, falta incluir `listDismissedSuggestions` no `GET`.
- `listDismissedSuggestions` casa por `chaves.includes(s.chave)`, mas a detecção esconde por qualquer chave de `s.chaves`: uma sugestão escondida por chave secundária aparece na lista com `sugestao: null`. Não corrigido (fora do escopo).

### Validação (parte 2)

- `npm run lint` e `npm run typecheck`: sem erros.
- `npm test -- --maxWorkers=4`: 284 arquivos passaram e 11 foram pulados; 3898 testes passaram e 104 foram pulados.
- `npm run guard:data`: 4 arquivos, 195 testes, tudo passou.
## Parte 3 (tela)

- Rota `/planejar/recorrencias` (`page.tsx`, `loading.tsx`); componentes em `src/components/planejar/recorrencias/`. Link "Ver todas as recorrências" na seção "Contas fixas previstas".
- Ordem: resumo do ciclo, sugestões (recolhidas), lista por recorrência, peso por mês e "Quando acaba". No desktop, lista e peso ficam lado a lado.
- A tela chama `recurrenceOverview`, `recurrenceHealth`, `suggestRecurrences`, `listDismissedSuggestions` e, só para contas e categorias do formulário, `getPlan`. Nenhuma soma é refeita.
- Selos de saúde em séries sem lançamento no ciclo aparecem em "Avisos sem cobrança neste ciclo" (renda e imposto ficam fora).
- "Criar recorrência" abre o `recurring-sheet` preenchido (nova prop `initial`), com data inicial 4 dias depois da última cobrança, para não prever de novo a que já veio.
- Dispensar e desfazer usam `POST`/`DELETE /api/recurring/suggestions/dismissal` (parte 2).

Validação:

- `npm run lint` e `npm run typecheck`: sem erros.
- `npm test -- --maxWorkers=4`: 283 arquivos passaram e 11 foram pulados; 3898 testes passaram e 104 foram pulados.
- `npm run guard:data`: 4 arquivos, 195 testes, tudo passou.
- `prettier --check` nas pastas alteradas: sem avisos.
- Não verificado: navegador (390 px e 1440 px), rotas de dispensa (parte 2) e leitura com o banco real.

## Parecer do QA

REPROVADO (2026-12-28, `c75bf31..19f05ef`). Vetada a conclusão até corrigir os achados 1 e 2 (ajuste 5); 3 a 6 pedem correção ou aceite registrado do dono.

| Ajuste | Resultado | Evidência |
| --- | --- | --- |
| 1. 3 em 4 meses, 15%, 3 dias | Atendido | `detect-recurrences.ts` (`monthlyPattern`); `detect-recurrences.test.ts` |
| 2. Estabelecimento e faixa | Parcial | agrupa pelo texto, ignora `merchantId` (achado 6); boleto e nome unidos |
| 3. Ruído | Parcial | lista de termos ok; descarte por várias cobranças vale só por faixa (achado 3) |
| 4. Sem repetir | Atendido | `known-commitments.ts`; aceitar a sugestão sem `estabelecimentoId` não a faz voltar (teste QA) |
| 5. Dispensar não volta | Não atendido | achados 1, 2 e 7; gravação sem texto nem valor: confirmada; sem migração |
| 6. Parou e mudou | Parcial | achado 5 |
| 7. Empréstimos e repasses | Atendido | `cycle-overview.ts`; limite dos repasses já documentado |
| 8. Totais | Parcial | um só cálculo, a tela não soma (`recorrencias-qa.test.ts`); achado 4 |
| 9. Peso por mês | Atendido | 12 meses, três séries, `terminos`; o peso é por mês civil |
| 10. Celular primeiro | Atendido no código | ordem e contador no SSR; não conferido em navegador (390 px) |

Achados:

1. Bloqueante. `detect-recurrences.ts:222-227` e `:250`: as chaves de faixas diferentes do mesmo favorecido colidem. Cobranças de 32,00/34,00/34,00 (dia 10) e 37,00 (dia 20): dispensar a primeira esconde a segunda.
2. Importante (junto do 1, derruba o ajuste 5). `dismiss-suggestion.ts:34-46`: ler e regravar sem trava; duas dispensas em paralelo (conector) deixam só uma.
3. Importante. `detect-recurrences.ts:183-187`: a mediana é por faixa. Seis compras mensais de valores distintos no mesmo estabelecimento viram seis sugestões.
4. Importante. Dupla contagem com cadastro plausível: série `BILL` "Fatura <emissor>" (sem "cartão") soma com as parcelas (`cycle-overview.ts:123-129`); série `LOAN_INSTALLMENT` sem dívida ligada, com 10 centavos de diferença, soma com a parcela da dívida (`cycle-overview.ts:314-322`; acontece também com atraso com encargos).
5. Menor. `series-health.ts:80`: um lançamento manual na conta vale como dado importado e produz "parou" em vez de "sem dados".
6. Menor. `detect-recurrences.ts:208-214`: mesmo `merchantId` com descrições diferentes não é agrupado.
7. Menor. `dismiss-suggestion.ts:65` procura só `s.chave`, a detecção esconde por qualquer `s.chaves`: a dispensada aparece como "Padrão que não aparece mais" (histórico mais barato importado depois). Desfazer funciona. A dispensa só volta se as chaves do mais antigo, do típico e do último mudarem juntas (caso raro).
8. Menor, desempenho. Uma abertura da página lê o histórico de 1140 dias 5 vezes (4 sem dispensas), séries e contas 5 vezes, e roda a detecção 3 vezes, além de `getPlan`: `recurrenceOverview` chama `suggestRecurrences`, a página chama de novo e `listDismissedSuggestions` de novo (`page.tsx:40-46`).

Conferido: única escrita nova é `memory.upsert` (`prisma-dismissal-repository.ts`); `prisma/`, saldos, faturas, Flex, Disponível e relatórios fora do diff; 401 sem sessão e com token do conector; tools de escrita só com `MCP_WRITE_ENABLED`; tokens `--fc-*`, `aria-expanded`, botões com alvo de 44 px; sem nomes reais no diff.

Testes do QA: `application/recurrence-insights-qa.test.ts` (8 casos `it.fails` reproduzem os achados 1, 2, 3, 4 (dois), 5, 6 e 7) e `app/(app)/planejar/recorrencias-qa.test.ts`.

Comandos: `lint` e `typecheck` sem erros; `npm test -- --maxWorkers=4` 287 arquivos passaram e 11 pulados (3921 passaram, 8 falhas esperadas, 104 pulados); `guard:data` 195 passaram; `prettier --check` ok nos arquivos da task. `next build` compilou e gerou as rotas novas (`DATABASE_URL` falsa).

## Correções pós-QA

Feitas em 2026-12-28. `prisma/`, telas (fora a troca de chamada), saldos, faturas, Flex, Disponível e relatórios não mudaram. Os critérios abaixo substituem os da parte 1 onde divergem.

1. **Chave.** `chave` = sha256 (32 hex) de conta + favorecido + `floor(ln(menor valor da faixa) / ln(1,15))`. Faixas do mesmo favorecido têm menores valores separados por mais de 15%, logo não colidem. O dia não entra: não é preciso para a unicidade e mudaria com a oscilação da data. `chaves` = a `chave` mais um hash por (favorecido ou estabelecimento, valor exato) da faixa. Cada dispensa cobre no máximo uma sugestão, a que mais compartilha hashes, e assim sobrevive a histórico antigo importado e a estabelecimento vinculado depois.
2. **Atomicidade.** Uma linha de `Memory` por dispensa (`recurrence-dismissed:<chave>`), com `create` e `deleteMany`; a unicidade `(userId, key)` resolve a corrida. Grava só `chave`, `chaves` e `dismissedAt`. A porta passou de `save` para `add` e `remove`.
3. **Mercado.** Favorecido com mediana acima de 2 cobranças por mês (todas as faixas, 4 meses) sai inteiro. O limite de 1 por mês por faixa continua.
4. **Dupla contagem.** Série é pagamento de fatura se o destino é cartão, se tem lançamento `CARD_PAYMENT` ou com a outra perna em cartão, ou pelo nome ("fatura" ou "cartão", só quando há cartão, a série não é cobrada nele e não é conta de consumo, como energia ou telefone). Série de empréstimo sem dívida que coincide com parcela cadastrada (conta, 3 dias, 15% do valor original ou devido hoje) conta uma vez, pela dívida.
5. **Sem dados.** Só conta como extrato `source` `IMPORT` ou `OPEN_FINANCE`, ou `importHash` que não seja `alias:` (linha casada com importação).
6. **Estabelecimento.** Com `merchantId`, ele é a base; cobrança de mesmo nome ainda sem vínculo acompanha, se o nome aponta para um só.
7. **Dispensadas.** A lista usa a mesma ligação que oculta.
8. **Leitura única.** `recurrenceInsights(userId, deps, { today? })` devolve `{ overview, health, suggestions, dismissed }`; usado pela tela, pela rota (mesma resposta de antes) e por `resumo_das_recorrencias`.
9. **Parcelas restantes.** Conta a parcela não quitada que está por lançar ou que é do ciclo atual em diante. A já lançada antes do ciclo sai, mesmo no mesmo mês civil. Empréstimos já contavam só as pendentes.

Limites:

- Série de fatura sem as palavras "fatura" ou "cartão" e sem nenhum `CARD_PAYMENT` ligado continua somando.
- Aumento acima de 15% cria outra faixa, que pode ser sugerida mesmo com a anterior dispensada.
- `sugerir_recorrencias` ainda lê o histórico duas vezes (chama `suggestRecurrences` e `listDismissedSuggestions`).

Validação: os 8 casos do QA viraram `it` e passam. `npm run lint` e `npm run typecheck` sem erros; `npm test -- --maxWorkers=4` 287 arquivos passaram e 11 foram pulados (3944 testes passaram, 104 pulados); `npm run guard:data` 195 passaram; `prettier --check` nos arquivos alterados sem avisos.

## Parecer do QA — 2ª rodada

APROVADO COM RESSALVAS (2026-12-28, `260c37b..e1dd33a`). Os 8 casos da 1ª rodada passam como `it`. Os achados 1 e 2 abaixo pedem correção ou aceite do dono registrado aqui. Justificativa para não vetar: os dois afetam só quais sugestões aparecem; nenhum total, saldo ou lançamento muda.

| Item verificado | Resultado | Evidência |
| --- | --- | --- |
| 1. Chave única, dispensada não volta, só hash | Parcial | `detect-recurrences.ts` (`suggestionKey`, `matchDismissals`); achado 1 |
| 2. Dispensa atômica e idempotente | Atendido | `prisma-dismissal-repository.ts` (uma linha, P2002 tratado); teste `Promise.all` da mesma dispensa; `owner-identifiers.test.ts` coerente, nenhum outro acesso a `db.memory` |
| 3. Mercado fora, 2 assinaturas dentro | Parcial | achado 2 |
| 4. Fatura, energia e empréstimo sem dobrar | Atendido | `cycle-overview.ts` (`isCardBill`, `sameInstallment`); achados 3 e 4 |
| 5. "Sem dados" x "parou" | Atendido | `series-health.ts` (`isFromStatement`); teste por origem |
| 6. Agrupamento por `merchantId` | Atendido | `payeeGroups`; testes |
| 7. Agregador nos três consumidores | Atendido | `page.tsx:31`, `insight-route.ts:15`, `tools/domains/recorrencias.ts:116`; equivalência em cenário completo, cada leitura uma vez |
| 8. `parcelasRestantes` | Atendido | a lançada antes do ciclo sai; a do ciclo atual com fatura aberta conta (critério registrado) |
| 9. Regressão | Atendido | nenhum `it.fails` anterior; `prisma/`, saldos, faturas, Flex, Disponível e relatórios fora do diff; dados sintéticos |

Achados:

1. Importante. `detect-recurrences.ts` (`matchDismissals`): a própria `chave` entra na contagem de chaves compartilhadas e ainda desempata. Dispensa de A (34,00); importa histórico de A a 30,00 e existe B a 37,00 no mesmo favorecido: B herda a chave antiga de A, a dispensa passa para B (some) e A, dispensada, volta. Sugestão: comparar primeiro só as impressões de valor; a `chave` só decide quando nenhuma impressão bate. Cenário raro.
2. Importante. `detect-recurrences.ts` (`isFrequentPayee`, limite 2): três assinaturas regulares no mesmo favorecido (cobrança via loja de aplicativos, por exemplo), ou duas mais uma compra avulsa por mês, saem inteiras. Antes de `e1dd33a` eram sugeridas; contraria o ajuste 2 ("várias assinaturas").
3. Menor. `cycle-overview.ts` (`isCardBill`): conta de consumo chamada "Fatura <operadora>", paga fora do cartão, sai das fixas e do peso mesmo com lançamento `EXPENSE` categorizado ligado.
4. Menor (por leitura, sem teste). `cycle-overview.ts` (`sameInstallment`): série de empréstimo sem dívida pode ser absorvida pela parcela de outra dívida (mesma conta, 3 dias, 15%) que já tem série própria, e o total fica menor.
5. Menor (por leitura). `page.tsx`: com o agregador, uma falha em qualquer leitura apaga os quatro blocos de uma vez.

Testes: `application/recurrence-rodada2-qa.test.ts` (4 casos `it.fails` para os achados 1, 2 (dois) e 3) e um caso novo em `http/insight-routes.test.ts`.

Comandos: `lint` e `typecheck` sem erros; `npm test -- --maxWorkers=4` 288 arquivos passaram e 11 pulados (3949 passaram, 4 falhas esperadas, 104 pulados); `guard:data` 195 passaram; `prettier --check` ok nos testes. `next build` e navegador não conferidos nesta rodada; o critério "Parte 3: tela" segue desmarcado.

## Correções pós-QA (2ª rodada)

Feitas em 2026-12-28. `prisma/`, saldos, faturas, Flex, Disponível e relatórios não mudaram; nenhuma escrita nova. Os critérios abaixo substituem os anteriores onde divergem.

1. **Dispensa antiga.** `matchDismissals` compara primeiro só os hashes de favorecido + valor exato; a `chave` só vale para a dispensa cujos valores não aparecem em sugestão alguma.
2. **Várias assinaturas.** Favorecido frequente (mediana acima de 2 cobranças por mês) deixou de sair inteiro: sugere as faixas de preço fixo (usadas iguais dentro de 1%, no máximo 1 por mês, dia até 3). Com mais de 4 faixas assim, nenhuma. O teste que esperava o descarte com a terceira cobrança fixa passou a esperar 3 sugestões.
3. **"Fatura <operadora>".** O nome não vale contra um gasto efetivado e categorizado, fora do cartão, ligado à série. Previsto não conta como evidência, porque só repete o cadastro.
4. **Empréstimo sem dívida.** Parcela de dívida com série própria ativa não absorve outra série; cada parcela já absorvia uma só (agora com teste).
5. **Falha de leitura.** A página já tratava; ganhou teste do estado de erro. Degradar por bloco não foi feito (aceito).

Limites:

- Duas assinaturas do mesmo favorecido com preços a menos de 15% um do outro caem na mesma faixa e não são sugeridas.
- Assinatura em favorecido frequente que reajusta mais de 1% só volta a ser sugerida quando as ocorrências usadas tiverem o mesmo preço.
- Pagamento de fatura importado como gasto categorizado e ligado a uma série "Fatura <emissor>" passaria a somar.

Validação: os 4 casos da 2ª rodada viraram `it`. `npm run lint` e `npm run typecheck` sem erros; `npm test -- --maxWorkers=4` 288 arquivos passaram e 11 foram pulados (3965 testes passaram, 104 pulados, nenhuma falha esperada); `npm run guard:data` 195 passaram; `prettier --check` nos arquivos alterados sem avisos.
