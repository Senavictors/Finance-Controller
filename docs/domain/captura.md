---
estado: real
fonte: src/server/modules/capture/domain/ (task FC2-F2-01)
ultima-revisao: FC2-F2-01 2026-12-23
---

# Captura (quick-add)

`parseQuickAdd(text, ctx)` transforma uma linha como `ifood 42,90 nubank` em um `Draft`. É puro, sem rede, roda no cliente e no servidor e nunca lança (ADR-024, camada 0). O chamador injeta `today` (`YYYY-MM-DD`, fuso `America/Sao_Paulo`), as contas (`AccountRef[]`), a conta padrão e o limite de parcelas. Não resolve categoria nem estabelecimento e não grava nada.

## Sintaxe aceita

| Item | Exemplos |
|---|---|
| Valor | `42,90`, `42.90`, `1.250,00`, `2.400`, `8`, `R$ 42,90`, `50 reais` (`R$` e `reais` soltos são ignorados) |
| Parcelas | `10x`, `em 10x`, `10 vezes` (valor é o total); `10x de 240`, `10x 240` (valor é a parcela) |
| Data | `hoje`, `ontem`, `anteontem`, `amanhã`, `dd/mm`, `dd/mm/aa`, `dd/mm/aaaa`, `dia 5`, `dia 31/10`, `sexta`, `terça-feira` |
| Transferência | `transf 500 pj → itau`, `->`, `=>`, `pra`, `para`, `transferi`, `pix` com duas contas |
| Entrada | `salário`, `receita`, `entrada`, `reembolso`, `rendimento`, `freela`, `recebi`, `recebido`, `+500` |
| Despesa | padrão; `gastei`, `paguei`, `comprei` forçam e saem da descrição |
| Estorno | `estorno`, `estornado`, `devolução` (entrada com `isRefund`) |
| Tag | `#trabalho` no início ou depois de espaço |

A ordem das palavras é livre. O que não é reconhecido vira a descrição, com a grafia original.

## Valor
- Com vírgula, ela é o decimal e os pontos são milhar. Só com ponto: três dígitos depois dele é milhar (`2.400`), um ou dois é decimal (`1.5`). Outro formato (`12,345`) não é adivinhado: `AMBIGUOUS_AMOUNT` e valor nulo.
- Zero ou negativo: `ZERO_AMOUNT`. Acima do que cabe em uma coluna `Int` de centavos: `AMBIGUOUS_AMOUNT`.
- Com mais de um valor, vale o primeiro (`MULTIPLE_AMOUNTS`).
- Abreviações (`2k`) e números por extenso não são lidos. Moeda estrangeira (`us$`, `usd`, `u$s`, `u$`, `dolar`, `dolares`, `eur`, `euro`, `euros`, `€`, com ou sem acento, como palavra inteira ou colada ao número) não é convertida: o valor fica nulo (entra em `missing`) e sai `FOREIGN_CURRENCY_UNSUPPORTED`, para ninguém gravar dólar como real.
- O total da compra é o que vai em `amountCents`, nunca a parcela. Parcelas vão de 2 ao limite (`maxInstallments`, default 48); `1x` é à vista. Em `2400 10x de 240`, o total escrito também é consumido; se não for igual a parcelas vezes valor, vale o das parcelas e sai `MULTIPLE_AMOUNTS`.

## Data
- Sem data no texto: `today`, com `dateSource: 'DEFAULT'`.
- `dd/mm` é a ocorrência mais recente que não passa de `today + 31 dias`.
- `dia N` é o `N` mais recente até hoje, pulando meses que não têm o dia.
- Dia da semana é sempre anterior a hoje (para hoje, use `hoje`).
- Data inexistente: `INVALID_DATE` e cai em `today`. Data futura é aceita com `DATE_IN_FUTURE`.

## Conta
- Casa o nome ou um apelido como palavra inteira, sem acento e sem caixa; o apelido mais longo vence.
- Mesmo apelido em duas contas: `AMBIGUOUS_ACCOUNT` com os ids em `candidates`, sem escolher.
- Com duas contas fora de transferência, vale a primeira.
- A conta padrão só entra quando o texto não cita a origem (`source: 'DEFAULT'`).
- Se `x` é apelido de conta, `10 x` é valor e conta, não parcelamento.

`buildAccountRefs` deriva os apelidos, porque o banco não os guarda: o nome inteiro (como está e só com as palavras reunidas por espaço: `Nubank - PJ` também responde por `nubank pj`), o `issuerKey` quando uma única conta o usa (e ele não é o nome de outra) e cada palavra de dois ou mais caracteres que só aquela conta tem. Palavra é uma sequência de letras e números: espaço, hífen, parênteses, barra, ponto e `&` separam. Nome só de pontuação não gera apelido. Palavras genéricas (`conta`, `cartão`, `banco`, `mercado`, `pago`, gatilhos do parser) nunca viram apelido sozinhas.

## Confiança

`0,40 valor + 0,25 descrição + 0,25 conta + 0,10 coerência`, menos `0,15` por aviso de ambiguidade (`AMBIGUOUS_*`, `MULTIPLE_AMOUNTS`), entre 0 e 1, com duas casas.

- Conta vinda do default vale metade. Em transferência, cada conta vale metade do termo.
- Coerência é zero quando há aviso de ambiguidade.
- Texto vazio tem confiança 0.
- `needsFallback`: confiança abaixo de 0,6, sem valor, ou sem descrição (transferência não exige descrição).

## Limites
Só os primeiros 500 caracteres são lidos, sem partir a última palavra (`TEXT_TRUNCATED`). `spans` devolve a posição de cada trecho no texto original, para os chips da UI.
