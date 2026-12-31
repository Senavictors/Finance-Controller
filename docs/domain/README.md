# Domínio

Linguagem, entidades, invariantes e regras de negócio do Finance Controller 2.0. Convenção de frontmatter (`estado`/`fonte`/`ultima-revisao`) em [`../README.md`](../README.md).

## Regras que atravessam o domínio

- Valores em centavos inteiros; datas de calendário ao meio-dia UTC (ADR-002).
- O saldo vem do ledger; `AccountBalance` é cache derivado e reconciliável (ADR-019).
- Futuro é dado: recorrências, parcelas, faturas e renda são lançamentos PLANNED que casam com os reais (ADR-020).
- Transferência é um par de lançamentos ligados (ADR-004); ciclo de fatura por mês de vencimento (ADR-008).
- Fórmulas das engines (Disponível, Flex, renda MEI, modo Aperto): `../product/especificacao-fc2.md` §5.

## Legado 1.x (referência)

Documentos do 1.x movidos para cá; descrevem o comportamento antigo e serão reavaliados na F6 ou descartados:

- [`goals.md`](goals.md) — metas do 1.x
- [`forecast.md`](forecast.md) — previsão do 1.x (substituída pela engine Disponível)
- [`financial-score.md`](financial-score.md) — score financeiro do 1.x
- [`insights.md`](insights.md) — insights do 1.x

## Implementados do 2.0

- [`categories.md`](categories.md) — categorias padrão BR, natureza Must/Need/Want e chaves de sistema (F1-07)
- [`dividas.md`](dividas.md) — Price, juros de atraso, cheque especial, rotativo, ordem por taxa e pagamento de parcela (F1-05)
- [`cartoes.md`](cartoes.md) — ciclo de fatura, `statementKey`, parcelas, pagamento, estorno e mover (F1-03)
- [`reconciliacao.md`](reconciliacao.md) — conferência de saldo numa data e ajuste idempotente (F1-04)
- [`captura.md`](captura.md) — sintaxe do quick-add, valor, data, conta e confiança (F2-01)
- [`merchants.md`](merchants.md) — chave de estabelecimento, memória de categoria e conta, sugestões (F2-02)
- [`regras-e-merchants.md`](regras-e-merchants.md) — limpeza de descrição e motor de regras (F4-03)
- [`transporte.md`](transporte.md) — teto do ciclo, valor por dia presencial e finalidade trabalho/pessoal (EX-37)

## Planejados do 2.0 (nascem sob demanda, por módulo)

Cada um é criado pela task que implementa o módulo correspondente:

- `glossary.md` — linguagem compartilhada (ciclo de renda, caixa x flex, Aperto, outstanding)
- [`ledger.md`](ledger.md) — status, kinds, saldo, cheque especial, transferências (F1-01, feito; reconciliação: F1-04)
- `cartoes.md` — ciclo de fatura, parcelas, estorno (F1-03)
- `dividas.md` — Price, juros, ordem por taxa (F1-05)
- [`renda-mei.md`](renda-mei.md) — base + dia presencial, DAS, teto anual (F1-06, feito)
- `recorrencias.md` — RRULE, PLANNED, matching (F3-01)
- [`flex.md`](flex.md) — 3 baldes, ciclo, ritmo e watchlists (F3-03, feito)
- [`disponivel.md`](disponivel.md) — modos Normal e Aperto (F3-02, feito)
- `importacao.md` — lote, hash, Inbox (F4-01)
