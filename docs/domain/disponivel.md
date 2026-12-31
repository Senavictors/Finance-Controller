---
estado: real
fonte: src/server/modules/budget/ (domain, application, infra); src/app/api/available/; tasks FC2-F3-02 e FC2-EX-38; ADR-021; ADR-035; spec §5.1
ultima-revisao: 2026-12-31
---

# Disponível: quanto posso gastar

Engine pura `computeAvailable` mais o use-case `getAvailable`. Somente leitura. Centavos inteiros; datas `YYYY-MM-DD`; `today` sempre é parâmetro. Exemplos fictícios.

## Fórmulas

```text
caixaFimCiclo = Σ saldo + Σ entradas(data <= fim) − Σ saídas(data <= fim)
livre   = min(flex − gastoFlex, caixaFimCiclo − colchão)      limitedBy: 'flex' no empate
porDia  = trunc(livre / diasRestantes)                          diasRestantes >= 1
ritmo   = gastoFlex ÷ (flex × diaAtual ÷ diasNoCiclo)           null se flex = 0

dataRenda       = max(hoje, renda pendente)
devidoAntes     = Σ saídas com data < dataRenda
disponivelAgora = Σ saldo + Σ limite do cheque especial
falta           = max(0, devidoAntes − max(0, disponivelAgora)) + max(0, −disponivelAgora)
Aperto          = há renda pendente e falta > 0
```

- O limite do cheque especial entra só em `disponivelAgora` e na faixa do gráfico. Nunca aumenta o caixa nem o livre.
- Atrasados entram inteiros no caixa e em `devidoAntes`; na série caem em hoje.
- Vencimento no próprio dia da renda não entra em `devidoAntes`. Com a renda vencida e pendente, só os atrasados entram.
- Série: de hoje até `max(fim do ciclo, data da renda)`, um ponto por dia.

## Aura (limiares v1, RN-08)

| Estado | Quando |
| --- | --- |
| `hot` | Aperto, ou `livre < 0`, ou `caixaFimCiclo < 0` |
| `tense` | senão, `ritmo > 1` ou limitado pelo caixa |
| `calm` | o resto |

O ADR-021 (itens 6 e 7) descreve outros limiares e `floor` no R$/dia; vale a task (RN-08 e `trunc`) até uma errata.

## Composição do caixa

- Contas: CHECKING, SAVINGS, WALLET e BUSINESS não arquivadas. Saldo = `balanceCleared + balancePending`. INVESTMENT e CREDIT_CARD ficam fora.
- `cashBreakdown`: `balance + inflows − statements − fixed − installments − tax = cashEndOfCycleCents`.

| Item (`source`) | Origem |
| --- | --- |
| `PLANNED_TX` | lançamentos `PLANNED` de contas de caixa (séries, renda, avulsos) |
| `STATEMENT` | faturas com `total − pago > 0`, pelo vencimento, inclusive a aberta |
| `LOAN_INSTALLMENT` | parcelas pendentes (`amountDueNow`, com encargos) ou o previsto que as representa |
| `TAX` | DAS (`occurrenceKey` `das:`) e séries `TAX` |

## Sem dupla contagem

- `PLANNED` de conta de cartão não entra: compra e parcela contam pela fatura.
- Transferência entre contas de caixa não entra. Para fora do caixa (ex.: investimento) é saída; de fora para o caixa é entrada.
- Pagamento de fatura agendado e ligado à fatura: o `pago` da fatura já o desconta, então conta o previsto (nunca depois do vencimento) mais o restante da fatura.
- Pagamento estimado por série (sem vínculo com fatura): é descartado quando o cartão tem fatura com vencimento a até 15 dias dele; a fatura vale. Cada fatura absorve uma estimativa só (a mais próxima). Pagamento ligado a uma fatura nunca é tratado como estimativa.
- Parcela com previsto correspondente (vínculo direto, ou série com `loanId` e vencimento a até 16 dias): conta uma vez, pelo valor do previsto, em `installmentsCents`, na data do previsto limitada ao vencimento da parcela (nunca depois). Só saídas cobrem parcelas. Previsto de parcela já paga ou ignorada é descartado.
- Itens repetidos por `{source, id}` contam uma vez.

## Renda e ciclo

O ciclo é o do orçamento (`docs/domain/flex.md`): começa no `payDay` nominal. A data de Aperto e do fim da série é a do previsto de renda pendente mais antigo (chave `income:`, série `INCOME` ou ligada a `IncomeRule`), já ajustada para dia útil, e pode diferir do fim do ciclo.

## Orçamento flex

Vem de `getFlex`. Sem ciclo gravado e sem ciclo anterior para herdar, a engine recebe `flex = 0` e gasto `0` (com herança, usa o flex herdado, ainda com `budget.isVirtual`): `pace = null`, `livre = min(0, caixa − colchão)`. O gasto real segue em `budget.spentFlexCents`. O colchão das configurações continua valendo. Parcela de cartão `PLANNED` com data já alcançada conta como gasto mesmo antes do sync de status.

## Limites do ciclo (FC2-EX-38)

`getAvailable` devolve `limits`: o mesmo `LimitsResult` de `getFlex` (ver `flex.md`) mais `uncoveredCents`. Nenhuma consulta nova, e nenhum número do Disponível muda.

```text
uncoveredCents = max(0, Σ restantes positivos dos principais e de rest − max(0, livre))
```

Sublimite não entra na soma: já está dentro do limite da mãe. O valor é maior que zero quando algum limite estourou ou quando o caixa é menor que o Flex.

Exemplo fictício: restantes de 245,00, 200,00 e 800,00 (soma 1.245,00) com livre limitado pelo caixa em 900,00 dão `uncoveredCents` de 345,00. Os restantes de cada limite não mudam.

## Cenários

| Cenário | Entrada | Resultado |
| --- | --- | --- |
| A | saldo −300,00, limite 1.000,00, fatura 800,00 e fixa 100,00 antes da renda | Aperto, falta 200,00; caixa −1.200,00; R$/dia −75,00 em 16 dias |
| A com limite 200,00 | idem | falta 1.000,00 |
| B | saldo 500,00, sem limite, fatura 600,00 e boleto 200,00 | Aperto, falta 300,00 |
| C | saldo 5.000,00, 2.400,00 a vencer, flex 1.500,00, colchão 200,00 | Normal, livre 1.500,00, R$/dia 48,38, `calm` |
| D | saldo 1.000,00, parcela vencida 400,00 e fatura 700,00 | Aperto, falta 100,00; sem a parcela, Normal |

## Como a tela Hoje (FC2-F3-04) deve consumir

Em um Server Component:

```ts
import { requireAuth } from '@/server/auth'
import { calendarDayInZone, getAvailable } from '@/server/modules/budget'
import { getAvailableDeps } from '@/server/modules/budget/infra/default-deps'

const { userId } = await requireAuth()
const view = await getAvailable(userId, { today: calendarDayInZone(new Date()) }, getAvailableDeps())
```

No cliente: `GET /api/available` (mesmo objeto; `?date=AAAA-MM-DD` só fora de produção).

| Campo | Significado |
| --- | --- |
| `mode` | `NORMAL` ou `APERTO` (troca o hero) |
| `state` | aura `calm`, `tense`, `hot` |
| `freeCents`, `perDayCents` | livre e R$/dia; podem ser negativos (a UI decide como mostrar) |
| `limitedBy` | "limite: flex" ou "limite: caixa" |
| `pace` | ritmo sem arredondar (2 casas só na tela); `null` sem flex |
| `cycle` | `start`, `end`, `dayIndex`, `daysInCycle`, `daysRemaining` |
| `cashEndOfCycleCents`, `cashBreakdown` | caixa no fim do ciclo e sua composição |
| `squeeze` | `null` sem renda pendente. Existe também em modo Normal (falta 0). Traz `incomeDate`, `dueBeforeCents`, `availableNowCents`, `shortfallCents` ("falta") e `dueBefore` |
| `cashSeries` | `{ date, balanceCents, events }` por dia |
| `floorCents`, `minBalanceCents`, `firstBelowFloorDate` | faixa do limite no gráfico |
| `overdraftUse` | por conta, `usedCents` sem clamp: mostre `min(usado, limite)`; `usado > limite` é excedente |
| `today`, `nextIncomeDate` | datas usadas no cálculo |
| `budget` | `isVirtual` (convide a definir o flex), `mode`, `flexCents`, `spentFlexCents`, `cushionCents`, `assumptions` |
| `dueItems` | "vence em breve": itens até o horizonte, por data, com `label` |
| `limits` | limites separados do ciclo e `uncoveredCents` |
| `outstanding` | vencidos com `daysOverdue` (previsto só além da tolerância da série) |

Com `budget.isVirtual`, o `freeCents = 0` não significa "nada a gastar": mostre o convite para definir o flex.

## Limites conhecidos

- Lançamento de cartão sem fatura vinculada só entra no caixa depois do sync de cartões.
- Previsto de renda antigo e nunca confirmado mantém a data de renda no passado.
- Parcela representada por um previsto usa o valor do previsto, sem os encargos de atraso.
- Cheque especial e rotativo não geram parcela; o custo aparece quando os juros são lançados.
