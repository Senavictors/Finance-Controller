---
estado: real
fonte: src/server/modules/imports/, scripts/import-batch.ts (tasks FC2-EX-01, FC2-F4-01); decisão em ADR-033
ultima-revisao: 2026-12-26
---

# Importação por lote normalizado

Para quando o extrato já foi lido fora do app (pelo assistente do dono ou por um conversor local). Arquivos (OFX, CSV e PDF) entram pelo mesmo caminho: ver "Importação de arquivo" no fim.

## Formato
```json
{
  "source": "fatura-cartao-2030-01",
  "accounts": [{ "name": "Cartão Exemplo", "type": "CREDIT_CARD", "creditLimit": 100000, "closingDay": 1, "dueDay": 10 }],
  "categories": [{ "name": "Feira", "type": "EXPENSE", "parent": "mercado" }],
  "entries": [
    { "externalId": "001", "date": "2030-01-15", "amountCents": 1250, "kind": "expense",
      "account": "Cartão Exemplo", "category": "mercado", "description": "Loja exemplo", "tags": ["credito"] }
  ]
}
```

- `kind`: `expense` (saída), `income` (renda), `refund` (estorno: abate o gasto da categoria).
- `status`: `CLEARED` (padrão), `PENDING` (a confirmar) ou `PLANNED` (previsto).
- `category`: chave ou nome; desconhecida ou ausente passa pelas [regras](regras-e-merchants.md); sem regra, grava sem categoria e marca para revisão.
- Conta citada que não existe e não veio em `accounts`: nada é gravado e o retorno lista `unknownAccounts`.

## Regras
- Idempotência: `importHash = sha256(source + externalId)`, único por usuário. Reenviar não duplica.
- Cada lançamento é criado pelo ledger; falha de um vira item em `issues` e os demais entram.
- Não envie transferência entre contas próprias, pagamento de fatura nem reembolso de terceiros.
- `dryRun: true` devolve as contagens sem gravar nem criar nada.

## Script local
```bash
npm run import:batch -- private/<pasta>/lote.json --dry-run
npm run import:batch -- private/<pasta>/lote.json --zero-balances
```
O arquivo precisa estar em `private/` (fora do Git). `--zero-balances` cria um ajuste fora do orçamento que zera o saldo efetivado de cada conta do lote, porque histórico sem transferências não fecha com o banco.

## Importação de arquivo (FC2-F4-01)
A tela Mais > Importar envia o arquivo para `POST /api/imports` (multipart: `file`, `accountId`, `dryRun`, opcionais `kind`, `mapping`, `password`). O use-case `importFile` lê em memória, traduz cada linha para o lote normalizado acima e chama `importEntries`. Não existe segundo caminho de gravação, e o contrato da tool `importar_lancamentos` não mudou.

```text
bytes (até 4 MB, nunca em disco)
  -> detectFormat            OFX | CSV | PDF, pelo conteúdo
  -> parseOfx | parseCsv | leitor de PDF   -> ParsedRow[] (data ao meio-dia UTC, centavos com sinal)
  -> rowsToEntries           ImportEntryInput[] + ignorados + avisos
  -> importEntries           dedupe por importHash, grava pelo ledger
```

### Regras
- **Chave de dedupe**: `source = arquivo-<id da conta>` e `externalId = AAAA-MM-DD:centavos:DESCRICAO[:pNdeM]:ocorrencia`. A descrição é normalizada (maiúsculas, sem acento, sem pontuação, 40 caracteres); a parcela entra à parte para a parcela do mês seguinte não virar duplicata; a ocorrência separa compras idênticas no mesmo dia. Arquivos diferentes com período sobreposto deduplicam linha a linha. `normalizeForHash` não pode mudar depois que houver dados importados.
- **Sinal**: negativo vira `expense`; positivo vira `income`, ou `refund` quando a conta é cartão, o parser marca estorno ou a descrição começa com "Estorno".
- **Fora da importação** (contados em `ignored`, aviso `NON_SPENDING_IGNORED`): pagamento de fatura, transferência entre contas próprias, dinheiro de empréstimo e linhas de valor zero. O reconhecimento é pela descrição (`domain/file/classify.ts`), em qualquer formato: na conta, "FATURA PAGA" no começo e "PAGAMENTO/PAGTO FATURA" seguido do fim do texto, de um número, de "cartão", de uma bandeira ou de um emissor de cartão; na fatura, "PAGAMENTO/PAGTO/PGTO" no começo, sozinho ou seguido de "recebido", "efetuado", "obrigado", "fatura", "débito", "boleto", "on line" ou "com saldo"; e "MESMA TITULARIDADE", "ENTRE CONTAS", aplicação e resgate de investimento. "PAGTO FATURA" de luz, telefone ou internet é gasto e entra. Transferência para outra conta do dono descrita só com o nome do titular **não** é reconhecida e entra como gasto ou renda.
- **Descrição**: CPF e CNPJ (mascarados ou não), agência, conta, final de cartão, chave Pix e e-mail são removidos antes de gravar e de montar a chave, em todos os formatos.
- **Parcela**: vem do parser ou do rótulo "Parcela N/M" na descrição. Em fatura com ciclo conhecido (PDF), a parcela N listada com a data da compra é gravada N-1 meses depois, sempre dentro do ciclo do documento (do dia seguinte ao fechamento anterior até o fechamento). Fatura Nubank sem a linha de período fica sem ciclo, e a data não muda. Com fechamento nos dias 29 a 31 o começo calculado do ciclo pode errar em até 3 dias; a chave guarda a data do arquivo. Em OFX e CSV a data fica como veio.
- **Planilha de cartão com compra positiva**: quando a maioria das linhas é positiva e o dono não enviou mapeamento, o sinal do arquivo é invertido (aviso `SIGN_INVERTED`), e a compra entra como despesa. Empate entre positivas e negativas não inverte.
- **CSV**: colunas reconhecidas pelo cabeçalho; sem isso a rota devolve `422 MAPPING_REQUIRED` com cabeçalhos, até 5 linhas de amostra, o separador detectado, se a primeira linha é cabeçalho e quantas linhas de preâmbulo pular (a tabela começa na primeira linha com o número de colunas mais comum), e a tela reenvia com `mapping`. O mapeamento indicado pelo dono é salvo por conta (ver abaixo).
- **Conta**: fatura em PDF exige conta de cartão e extrato em PDF exige conta comum (`ACCOUNT_KIND_MISMATCH`).
- **Privacidade**: o arquivo não é gravado em disco nem em log; o lote guarda um rótulo genérico ("Extrato OFX"), nunca o nome do arquivo.
- `dryRun` devolve a prévia: novos, já existentes, sem categoria, ignorados, com erro, período e avisos.

### Erros
`FILE_EMPTY`, `FILE_TOO_LARGE` (413), `FORMAT_NOT_RECOGNIZED`, `MAPPING_REQUIRED`, `MAPPING_INVALID`, `ACCOUNT_NOT_FOUND` (404), `ACCOUNT_KIND_MISMATCH`, `NO_ROWS`, `IMPORT_TOO_LARGE` (mais de 2000 lançamentos) e os de PDF em [importacao-pdf.md](../integrations/importacao-pdf.md). Corpo: `{ error, code, details? }`, com `error` em português.

### Limitações conhecidas
- O mesmo período importado em dois formatos (PDF e CSV, por exemplo) duplica: a chave usa a descrição, que muda de um formato para o outro. A prévia avisa (`ALREADY_IMPORTED`), sem bloquear.

## Duplicados entre caminhos (FC2-EX-14)

Além do `importHash`, `importEntries` compara o conteúdo (`domain/duplicates.ts`): mesma conta, mesmo dia, mesmo valor com sinal, mesma descrição normalizada (a mesma normalização da chave do arquivo, sobre a descrição atual ou a original; os dados sensíveis só são removidos de um dos lados, para casar com o que o arquivo gravou sem eles) e parcelas não conflitantes. Cada lançamento já gravado absorve no máximo um novo.

- Importação de arquivo (tela e `importar_arquivo`): compara com qualquer lançamento da conta, venha de lote, tela, tool ou outro arquivo.
- Lote normalizado (`importar_lancamentos`): compara só com o que veio de arquivo; entre lotes, `externalId` diferente continua sendo lançamento diferente.
- Ficam fora da comparação os previstos (`PLANNED`) e a ocorrência de recorrência ainda à espera da cobrança, que seguem pelo matching.
- Mesma conta, data e valor com outra descrição só é apontado (`possibleDuplicates`) e é gravado.
- O resultado traz `duplicateEntries` e `possibleDuplicates` (até 100 cada), também na simulação.
- `forceDuplicates` (`externalId`) grava um duplicado por conteúdo mesmo assim; nunca vale para `importHash` já gravado. Sem nada novo, `batchId` é `null` e `previousBatchId` aponta o lote anterior. A tela Importar lista os duplicados e permite marcá-los.
- Estorno em conta de cartão vira ajuste e não é vinculado a nenhuma fatura (comportamento do `importEntries`): o total da fatura no app fica maior que o do banco.
- OFX de cartão enviado para conta corrente é aceito (o OFX não chega ao use-case com o tipo da conta de origem).
- A conta de destino é resolvida pelo nome dentro do `importEntries`; duas contas que só diferem por maiúsculas se confundem.

## Período conferido (FC2-EX-19)

Itens novos, não `PLANNED`, com data até a última conferência da conta vêm em `reconciledPeriodEntries` (`externalId`, `date`, `amountCents`, `description`, `account`, `reconciledUntil`) na prévia e na gravação. Sem liberação não são gravados (`skippedByReconciledPeriod`); os demais entram. Reenviar o mesmo lote com a liberação grava só os que faltavam. Ver [`reconciliacao.md`](reconciliacao.md).

## Desfazer um lote (FC2-F4-07)
`undoImportBatch` apaga pelo ledger, um por transação, os lançamentos do lote; `dryRun` mostra a prévia. Só lote `PROCESSED`; depois fica `UNDONE`, e repetir não apaga nada. Se alguma exclusão falhar, o lote segue `PROCESSED`.

São mantidos, com o motivo: previsto que absorveu a linha importada (registro em `merge_log`, origem diferente de `IMPORT` ou criação anterior ao lote), conciliado, alterado à mão (`userLocked`), convertido em transferência ou pagamento de fatura, de série, e o que tem estorno, parcela ou aporte vinculado. Lançamento apenas revisado, sem alteração de campo, é apagado. Contas e categorias criadas pelo lote permanecem. Reimportar o mesmo arquivo depois recria o que foi apagado.

## Mapeamento de CSV salvo
Ao confirmar uma importação com mapeamento indicado pelo dono, ele é guardado por conta (`import_mappings`) com a assinatura do cabeçalho. A próxima planilha da conta com as mesmas colunas usa o salvo (aviso `SAVED_MAPPING`); colunas diferentes voltam ao reconhecimento automático. Sem cabeçalho, a assinatura é só a quantidade de colunas.

## Aviso de reimportação
A importação de arquivo avisa quando o mesmo conteúdo, ou a mesma conta com o mesmo período, já foi importado e não desfeito.

## Tools
`listar_importacoes`, `desfazer_importacao`, `listar_mapeamentos_de_csv` e `remover_mapeamento_de_csv` estão em `tools/domains/importacao.ts`; a ligação no registro é feita à parte.

### Ainda não existe
Casamento de transferências e de pagamento de fatura com o lançamento do outro lado (FC2-F4-04) e Inbox de revisão (FC2-F4-05).
