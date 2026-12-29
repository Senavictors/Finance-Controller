---
estado: real
fonte: src/server/modules/recurring/ (domain, application, infra, http); tasks FC2-F3-01 e FC2-EX-24; ADR-020, ADR-030, ADR-033 (proposto)
ultima-revisao: 2026-12-28
---

# Recorrências: série RRULE, previstos, matching e atrasados

Uma `RecurringSeries` descreve o que se repete (conta fixa, assinatura, renda, transferência, parcela, imposto). Cada ocorrência vira um lançamento `PLANNED` no ledger, que depois casa com o lançamento real. Exemplos desta página são fictícios.

## Série

- `amount` é guardado **assinado** em centavos (`INCOME` positivo, os demais negativos). A API e os use-cases recebem o valor **em módulo**; o sinal sai do `kind`.
- `TRANSFER` exige `toAccountId` e gera um par no ledger (`CARD_PAYMENT` quando o destino é cartão).
- Padrões: `amountTolerancePct = 10`, `dayTolerance = 3`, `autoConfirm = false`.
- `kind` não muda depois de criada.

## RRULE suportado

Implementação própria e pura (`domain/rrule.ts`): `FREQ` (DAILY, WEEKLY, MONTHLY, YEARLY), `INTERVAL`, `BYDAY` (sem ordinais como `1MO`; use `BYSETPOS`), `BYMONTHDAY` (inclui negativos), `BYMONTH`, `BYSETPOS`, `COUNT`, `UNTIL` (inclusivo). Qualquer outra parte (`WKST`, `HOURLY`...) lança `InvalidRRuleError`. A semana começa na segunda; `dtstart` só é ocorrência se casar com a regra; `COUNT` conta a partir do `dtstart`.

`buildMonthlyRRule(d)`: `LAST` usa `BYMONTHDAY=-1`; 1 a 28 usa o próprio dia; 29, 30 e 31 usam `BYMONTHDAY=28..d;BYSETPOS=-1` (último dia disponível). `BYMONTHDAY=31` literal, ou o dia implícito do `dtstart`, é reescrito para essa forma (`clampShortMonths`): nenhum mês é pulado.

## Materialização

- Horizonte: hoje + 90 dias (`MATERIALIZATION_HORIZON_DAYS`), com `hoje` em `America/Sao_Paulo`.
- Datas de `max(dtstart, materializedUntil + 1)` até `min(hoje + 90, until)`.
- Idempotência: `occurrenceKey = <seriesId>:<AAAA-MM-DD>`, única por usuário no ledger.
- Previsto: `status = PLANNED`, `source = RECURRING`, `seriesId`, descrição = nome da série.
- Série com `incomeRuleId` (renda MEI) **não** é materializada aqui: o módulo `income` já faz isso (RN-12).
- Série em conta arquivada não gera previstos.
- Editar a série refaz só as ocorrências com data >= hoje ainda `PLANNED`: atualiza no lugar (campos em `userLocked` ficam), cria as novas e apaga as que a regra deixou de gerar. Atrasados e casados não mudam. Em transferências o par não editado é recriado.
- Desativar apaga os `PLANNED` com ocorrência >= hoje; histórico e atrasados ficam.

Limitações: não há `EXDATE`, então uma ocorrência futura apagada à mão volta se a série for editada. Mudar o dia depois que a ocorrência do mês já foi casada pode gerar um segundo previsto no mesmo mês.

## autoConfirm

No job, previstos com data <= hoje viram `CLEARED` com `review = NEEDS_REVIEW`. Não é retroativo: datas anteriores à criação da série ficam `PLANNED`. Como o ledger não edita `review`, o previsto é apagado e recriado com a mesma `occurrenceKey` na mesma transação (o id muda).

## Matching

`matchPlanned(incoming, candidates)` (puro). Elimina: outra conta, usuário ou destino; sinal oposto; fora de `±dayTolerance` dias; previsto que não é `PLANNED` nem ocorrência ainda sem cobrança real (FC2-EX-13, ver `matching-e-transferencias.md`); série inativa.

| parcela  | peso | regra                                                                 |
| -------- | ---- | --------------------------------------------------------------------- |
| data     | 0,30 | `0,30 x (1 - dias / (tolerância + 1))`                                |
| valor    | 0,40 | inteiro se a diferença <= `amountTolerancePct` do previsto, senão 0    |
| merchant | 0,30 | `0,30 x similaridade` (Jaccard de tokens ou prefixo; `merchantId` = 1) |

- `MATCHED`: melhor score >= 0,75 e margem >= 0,15 sobre o segundo.
- `AMBIGUOUS`: melhor score >= 0,50 sem atender `MATCHED`.
- `NO_MATCH`: abaixo de 0,50.

A função aceita faixa de valor (`amountMinCents`/`amountMaxCents`), mas o schema não tem essas colunas: a infra usa só o percentual. Previstos sem série (renda, DAS) também são candidatos, com tolerâncias padrão.

### applyMatch

Numa única unit of work: o lançamento real é apagado e o `PLANNED` vira `CLEARED` com valor, data e descrição reais (categoria, estabelecimento, notas, tags e vínculos do real são levados; campos travados no previsto são respeitados). `rawDescription` e `source` do real não são transferidos (o ledger não os edita). Recusa (`RECURRING_MATCH_NOT_ALLOWED`) quando o real tem parcela de cartão ou de empréstimo, estorno ou conciliação vinculados. Previsto sem série e com vínculo de parcela (cartão ou empréstimo) ou conciliação nunca é candidato: casar engoliria uma despesa real dentro da parcela de outra compra. Com `autoConfirm`, série em conta arquivada é ignorada pelo job.

### Como captura, importação e bot chamam

Depois de criar o lançamento (fora de outra unit of work do ledger):

```ts
import { matchIncomingTransaction } from '@/server/modules/recurring'
import { getRecurringDeps } from '@/server/modules/recurring/infra/default-deps'

const result = await matchIncomingTransaction(userId, transactionId, getRecurringDeps())
// Use result.transactionId daqui em diante: o id original pode ter sido absorvido ou recriado.
```

- `MATCHED` + `applied`: `transactionId` é o do previsto.
- `AMBIGUOUS`: o lançamento é recriado com `NEEDS_REVIEW` (id novo, `reviewMarked: true`); `candidates` vem no retorno e **não é persistido**. Pares de transferência e lançamentos com `userLocked` não são recriados (`reviewMarked: false`).
- `reason: 'HAS_DEPENDENTS'`: há vínculos de outros módulos; nada é alterado.

## Atrasados

Derivado: `PLANNED` com `date < hoje - tolerância` (tolerância da série; 3 sem série). `listOutstanding(userId, today, deps)` devolve `daysOverdue`, do mais antigo; transferências aparecem uma vez (perna de origem). `isIncome` indica a ação "confirmar recebimento".

## Use-cases

Todos em `@/server/modules/recurring`; `deps = getRecurringDeps()`. `today` é `YYYY-MM-DD` (padrão: hoje no fuso de negócio).

| chamada                                                   | retorno                                              |
| --------------------------------------------------------- | ---------------------------------------------------- |
| `createSeries(userId, input, deps, { today? })`           | `{ series, materialized }`                           |
| `updateSeries(userId, seriesId, patch, deps, { today? })` | `{ series, materialized }`                           |
| `deactivateSeries(userId, seriesId, deps, { today? })`    | `{ series, removed }`                                |
| `materializeSeries(userId, seriesId, deps, { today? })`   | `{ created, updated, removed }`                      |
| `runDailyJob(deps, { today?, userId? })`                  | `{ series, created, confirmed, outstanding, failed }` |
| `matchIncomingTransaction(userId, transactionId, deps)`   | `MatchIncomingResult`                                |
| `applyMatch(userId, { incomingId, plannedId }, deps)`     | `{ transaction, removedId }`                         |
| `confirmPlanned(userId, { transactionId, amount?, date? }, deps)` | `{ transaction }`                            |
| `listOutstanding(userId, today, deps)`                    | `OutstandingItem[]`                                  |
| `listSeries(userId, { today?, activeOnly? }, deps)`       | `SeriesView[]` (com `nextDate`)                      |

`confirmPlanned` recusa previstos de renda MEI (`RECURRING_USE_INCOME_CONFIRM`): use `confirmIncomeReceipt` do módulo `income`.

## Rotas

| rota                         | uso                                  |
| ---------------------------- | ------------------------------------ |
| `GET /api/recurring`         | lista (`activeOnly=true`)            |
| `POST /api/recurring`        | cria (`rrule` ou `dayOfMonth`)       |
| `PATCH /api/recurring/[id]`  | edita                                |
| `DELETE /api/recurring/[id]` | desativa                             |
| `GET /api/cron/recurring`    | job diário (`Authorization: Bearer`) |

Erros: `{ error, code }`, códigos `RECURRING_*` (400/404/409) e os do ledger.

## Cron na Railway

A hospedagem é a Railway (ADR-033); não há `vercel.json`. Crie no projeto um **serviço cron** separado:

1. Variáveis: `CRON_SECRET` (o mesmo valor do serviço web) e `APP_URL` (URL do app).
2. Agenda: `0 9 * * *` (UTC), 06:00 em Brasília.
3. Comando (a imagem precisa ter `curl`; o processo deve encerrar ao terminar):

```bash
curl -fsS -H "Authorization: Bearer $CRON_SECRET" "$APP_URL/api/cron/recurring"
```

Sem `CRON_SECRET` no serviço web a rota responde 401. A resposta traz só contagens; `failed > 0` devolve 500 para a execução aparecer como erro, e a próxima recupera o que faltou.

## Análises (FC2-EX-24)

Somente leitura, fora a dispensa. Os critérios completos e o contrato estão na task `.agents/tasks/completed/FC2-EX-24-tela-de-recorrencias.md`.

| Caso de uso | O que faz | Regra em |
| --- | --- | --- |
| `suggestRecurrences` | sugere o que se repete e separa o que já tem cadastro | `domain/detect-recurrences.ts`, `domain/known-commitments.ts` |
| `dismissSuggestion`, `undoDismissal`, `listDismissedSuggestions` | dispensa por chave (hash), uma linha da tabela `Memory` por dispensa | `application/dismiss-suggestion.ts` |
| `recurrenceInsights` | os quatro resultados acima com uma leitura e uma detecção (tela, rota e resumo) | `application/recurrence-insights.ts` |
| `recurrenceHealth` | em dia, parou, sem dados ou mudou de valor | `domain/series-health.ts` |
| `recurrenceOverview` | resumo do ciclo, peso de 12 meses e términos | `domain/cycle-overview.ts` |

### O que vira sugestão

- Mensal: 3 ocorrências em 4 meses seguidos, valor até 15% e dia até 3 (virada de mês inclusive), com no máximo 1 cobrança por mês na faixa (mediana). Anual: cobranças separadas por um ano, até 3 dias.
- Favorecido não frequente (mediana até 2 cobranças por mês, somando as faixas): vale o critério acima.
- Favorecido frequente (mediana acima de 2): a faixa só é sugerida se for de preço fixo, com todas as ocorrências usadas iguais dentro de 1%. Mercado e corridas, de valor variado, ficam fora; várias assinaturas na mesma loja de aplicativos ou duas linhas da mesma operadora aparecem, e compras avulsas em outras faixas não as derrubam.
- Mais de 4 faixas fixas no mesmo favorecido frequente: nenhuma é sugerida (padrão de consumo).
- Limite: duas assinaturas do mesmo favorecido com preços a menos de 15% um do outro caem na mesma faixa, contam como várias cobranças por mês e não são sugeridas.

### Dispensa

A dispensa reencontra a sugestão primeiro pelos hashes de favorecido + valor exato. A chave da faixa só é usada quando nenhum desses hashes aparece em sugestão alguma, para uma faixa nova que herde a chave não sumir no lugar da dispensada.

### Totais

- Série é pagamento de fatura (fica fora) se o destino ou a outra perna é um cartão ou se há lançamento `CARD_PAYMENT`. Pelo nome ("fatura", "cartão") só quando não há gasto efetivado e categorizado, pago fora do cartão, ligado à série: esse é conta de consumo e entra nas fixas.
- Série de empréstimo sem dívida que coincide com uma parcela cadastrada (conta, 3 dias, 15%) conta uma vez, pela dívida. Cada parcela absorve uma só, e dívida com série própria ativa não absorve nenhuma.

As dependências ligadas ao banco vêm de `getRecurrenceInsightDeps()` (`infra/insight-deps.ts`).

A tela é Planejar > Recorrências (`/planejar/recorrencias`, componentes em `src/components/planejar/recorrencias/`): resumo do ciclo, sugestões, lista por recorrência e peso por mês. Ela só exibe o que os casos de uso devolvem.
