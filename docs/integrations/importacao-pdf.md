---
estado: real
fonte: src/server/modules/imports/domain/file/pdf/, src/server/modules/imports/infra/pdf-text.ts (task FC2-F4-02)
ultima-revisao: FC2-F4-02 2026-12-23
---

# Importação de PDF (Itaú e Nubank)

> **Experimental.** Só o **extrato Nubank** foi conferido com um documento real (calibração local de 2026-12-23: mesmo resultado do CSV do mesmo período, totais dos dias fechando, nenhuma linha não entendida). Fatura Nubank, extrato Itaú e fatura Itaú seguem só o layout descrito na especificação, e a senha de PDF protegido foi testada apenas com simulação. O caminho recomendado é exportar **OFX ou CSV** no banco. A tela avisa isso antes do envio e na prévia de todo PDF.

Extrato de conta e fatura de cartão em PDF com texto selecionável. Os layouts abaixo foram montados a partir da especificação; **só o extrato Nubank foi calibrado com um documento real**: trate os avisos como parte do resultado. Os parsers só leem; quem grava é o caso de uso de importação (`importFile` -> `importEntries`, ver [imports.md](../domain/imports.md)), ligado pelo adaptador `infra/pdf-reader.ts`.

## Biblioteca
`unpdf` (PDF.js empacotado para serverless): sem binário nativo, sem configurar worker, com acesso às coordenadas de cada pedaço de texto e suporte a senha. `pdf-lib` é só de desenvolvimento, para gerar PDFs sintéticos nos testes.

## Como funciona
1. `extractPdfLines(bytes, password?)` monta as linhas: agrupa por altura (tolerância 2), ordena da esquerda para a direita, separa colunas com dois espaços (vão maior que 12), páginas em ordem.
2. `parsePdfLines(lines, forcedKind?)` escolhe o parser de maior confiança (mínimo 0,6; empate é recusa) e devolve `ParseResult`.

Sinal: saída negativa, entrada positiva. Na fatura, compra e encargo são negativos; pagamento e estorno, positivos.

## Layouts esperados (exemplos sintéticos)

### Extrato Itaú (`PDF_ITAU_EXTRATO`)
```text
data lançamentos ag./origem valor (R$) saldo (R$)
01/09/2026 SALDO ANTERIOR 1.000,00
02/09/2026 PIX TRANSF PESSOA TESTE02/09 -150,00
02/09/2026 SALDO DO DIA 850,00
03/09/2026 PIX QRS MERCADO EXEMPLO03/09 -42,90
03/09/2026 DA EMPRESA EXEMPLO -89,90
```
Linhas de saldo não viram lançamento; servem de conferência. Com dois valores, o último é o saldo. Reconhecidos: `JUROS LIMITE` (juros), `IOF` e `SEGURO CREDITO` (tarifa), `DA` (débito automático), `PIX TRANSF` (pessoa), `PIX QRS` (comércio), `PAY`, `FATURA PAGA` (pagamento de fatura), `SISPAG` e estorno.

### Fatura Itaú (`PDF_ITAU_FATURA`)
```text
Resumo da fatura
Saldo da fatura anterior R$ 500,00
Total desta fatura R$ 244,65
Vencimento 15/10/2026
Fechamento 08/10/2026
Pagamentos efetuados
10/09 PAGAMENTO EFETUADO -500,00
Lançamentos: compras e saques
12/09 MERCADO EXEMPLO 03/10 120,00
ALIMENTACAO .SAO PAULO
Lançamentos internacionais
18/09 SERVICO EXEMPLO USD 10,00 cotação 5,00 50,00
IOF internacional 1,75
Lançamentos: produtos e serviços
20/09 SEGURO EXEMPLO 02/12 19,90
Encargos financeiros
JUROS DE MORA 3,00
Compras parceladas - próximas faturas
```
Vencimento e fechamento são obrigatórios. O ano das linhas `DD/MM` vem do fechamento. A linha `CATEGORIA .CIDADE` complementa a compra anterior. `NN/NN` fica na descrição, porque a data é a da compra e se repete a cada fatura. A seção de próximas faturas é ignorada.

### Extrato Nubank (`PDF_NUBANK_EXTRATO`)
```text
02 SET 2026 Total de entradas + 1.000,00
Total de saídas - 200,00
Transferência recebida pelo Pix PESSOA TESTE - •••.000.000-•• - BANCO TESTE (0001) Agência: 1 Conta: 00000-0 1.000,00
Compra no débito MERCADO EXEMPLO 42,90
```
Os valores vêm sem sinal; ele sai do começo da descrição: `Transferência recebida` (+) e `enviada` (−), `Compra no débito` (−), `Pagamento de fatura` e `de boleto` (−), `Valor adicionado para Pix no Crédito` (+, `PIX_CREDIT`), `Resgate de empréstimo` (+, `DEBT_DISBURSEMENT`), `Estorno` (+). Tipo desconhecido não é adivinhado: vira linha não entendida.

### Fatura Nubank (`PDF_NUBANK_FATURA`)
```text
Fatura fechada Período vigente: 08 SET a 07 OUT
Data de vencimento: 15 OUT 2026
Total a pagar R$ 148,90
Fatura anterior R$ 300,00
TRANSAÇÕES
08 SET •••• 0000 Mercado Exemplo R$ 42,90
12 SET •••• 0000 Loja Exemplo - Parcela 1/2 R$ 100,00
15 SET Pagamento em 15 SET -R$ 300,00
20 SET IOF de Pix no Crédito R$ 1,00
```
Vencimento é obrigatório e dá o ano das linhas. `Fatura anterior` (ou `Saldo anterior`) entra na conferência do total.

## O que a calibração do extrato Nubank ensinou
- Os dados do outro lado do Pix quebram em duas ou três linhas (banco, agência, conta), às vezes no meio do documento. Só a primeira linha termina no valor.
- Toda página repete cabeçalho (titular, documento mascarado, agência, conta, período) e rodapé (atendimento e ouvidoria).
- Por isso, dentro dos blocos de dia, **linha sem valor nenhum não é lançamento** e é ignorada sem aviso (linha com valor fora do fim vira `UNPARSED_LINE`); os totais do dia conferem se algo se perdeu. Um valor sozinho na linha e um tipo de movimento desconhecido continuam virando `UNPARSED_LINE`.
- Recebimento de empresa individual traz a raiz do CNPJ antes do nome: ela é removida da descrição.
- O mesmo extrato importado em PDF e em CSV **não deduplica** (as descrições diferem). Escolha um formato por conta.

## Avisos
Nenhuma mensagem cita valor, nome ou descrição.

| Código | Quando |
|---|---|
| `BALANCE_MISMATCH` | saldo do dia (Itaú) não fecha com os lançamentos |
| `TOTAL_MISMATCH` | soma da fatura difere do total, ou o total não foi encontrado |
| `DAY_TOTAL_MISMATCH` | total de entradas ou saídas do dia (Nubank) não fecha |
| `UNPARSED_LINE` | linha dentro da seção de lançamentos não entendida (informa o número) |
| `LOW_PARSE_CONFIDENCE` | mais de 5% das linhas não entendidas |
| `ROW_ERROR` | data que não existe |
| `FUTURE_SECTION_IGNORED` | seção de próximas faturas |
| `NO_ROWS` | nenhum lançamento |

Erros (`FileImportError`): `PDF_PASSWORD_REQUIRED`, `PDF_PASSWORD_INVALID`, `PDF_NO_TEXT_LAYER`, `PDF_TOO_LARGE`, `PDF_UNREADABLE`, `PDF_LAYOUT_UNRECOGNIZED`.

## O que sai das descrições
CPF e CNPJ (mascarados ou não), agência, conta, número e final de cartão, chave Pix aleatória, telefone em `+55`, e-mail e sequências de 11 dígitos ou mais. O nome de pessoa em Pix permanece, marcado com `counterpartyType: 'PERSON'`, para o usuário reconhecer o lançamento; a redação antes de IA é responsabilidade do módulo de IA.

## Limites
- 4 MB por arquivo e 30 páginas.
- Sem OCR: PDF escaneado é recusado.
- O PDF é processado em memória e não é guardado; a senha não é registrada.

## Calibração local
1. Coloque os PDFs reais em `private/` (ignorada pelo Git). Nunca os copie, nem o texto extraído deles, para outra pasta.
2. Rode os parsers localmente sobre eles e confira: tipo detectado, avisos vazios e totais batendo.
3. Ajuste encontrado vira mudança no parser e na fixture **sintética** em `tests/fixtures/pdf/`, reescrita à mão.
4. Rode `npm run guard:data` antes de qualquer commit.
