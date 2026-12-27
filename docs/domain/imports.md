---
estado: real
fonte: src/server/modules/imports/, scripts/import-batch.ts (tasks FC2-EX-01, FC2-F4-01, FC2-EX-20, FC2-EX-21); decisão em ADR-033
ultima-revisao: 2026-12-27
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
- Não envie transferência entre contas próprias, pagamento de fatura nem reembolso de terceiros. Se vierem, valem as regras de "O que a importação reconhece".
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
- **Fora da importação** (contados em `ignored`, detalhados em `ignoredLines`/`linhasDeixadasDeFora`, aviso `NON_SPENDING_IGNORED`): pagamento de fatura (na conta, a saída segue as regras de pagamento de fatura abaixo), transferência entre contas próprias, dinheiro de empréstimo e linhas de valor zero. O reconhecimento é pela descrição (`domain/file/classify.ts`), em qualquer formato: na conta, "FATURA PAGA" no começo e "PAGAMENTO/PAGTO FATURA" seguido do fim do texto, de um número, de "cartão", de uma bandeira ou de um emissor de cartão; na fatura, "PAGAMENTO/PAGTO/PGTO" no começo, sozinho ou seguido de "recebido", "efetuado", "obrigado", "fatura", "débito", "boleto", "on line" ou "com saldo"; e "MESMA TITULARIDADE", "ENTRE CONTAS", aplicação e resgate de investimento. "PAGTO FATURA" de luz, telefone ou internet é gasto e entra. Transferência para outra conta do dono descrita só com o nome do titular só é reconhecida com o cadastro preenchido (ver "Contraparte que é o próprio dono"); sem ele, entra como gasto ou renda.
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
- Possível duplicado (ver abaixo) é listado em `possibleDuplicates` e **não** é gravado sem confirmação.
- O resultado traz `duplicateEntries` (até 100) e `possibleDuplicates`, também na simulação. Os possíveis vêm 100 por vez: `possibleDuplicatesTotal`, `possibleDuplicatesHasMore` e `possibleDuplicatesOffset`. Confirmar vale pelo identificador, listado ou não (até o tamanho do lote).
- `forceDuplicates` (`externalId`) grava um duplicado por conteúdo mesmo assim; nunca vale para `importHash` já gravado. Sem nada novo, `batchId` é `null` e `previousBatchId` aponta o lote anterior. A tela Importar lista os duplicados e permite marcá-los.

## Possível duplicado (FC2-EX-20)

Vale para os três caminhos (tela, `importar_arquivo`, `importar_lancamentos`). É possível duplicado o item novo que:

- tem a mesma conta, dia e valor de um lançamento já gravado, com outra descrição (`reason: SAME_AMOUNT`); ou
- tem valor igual à soma de 2 a 6 lançamentos do mesmo dia, conta e sinal, ainda não usados por outro item (`DAY_SUM`, `domain/day-sum.ts`). A busca olha os 12 maiores candidatos menores que o valor e prefere o menor grupo.

- é pagamento de fatura ou perna de transferência com um já registrado **em data vizinha** (±1 dia) e ainda não consumido (`CARD_PAYMENT_NEAR_DATE`, `TRANSFER_LEG_NEAR_DATE`).

Não é gravado: vem com os lançamentos que motivaram a suspeita, e `skippedByPossibleDuplicate` conta quantos ficaram de fora. Entra com o identificador em `confirmarPossiveisDuplicados` (ou `forcarDuplicados`/`forceDuplicates`); na tela, "Importar mesmo assim". Confirmar e reenviar não grava de novo. No lote normalizado, a suspeita vale contra o que veio de arquivo, de tela ou de tool, não contra outros lotes normalizados. Ajuste de saldo e previsto não contam.

## O que a importação reconhece (FC2-EX-20)

`application/settle.ts`. Na prévia, as listas dizem o que será feito.

**Transferência entre contas próprias.** Usa o motor de sugestões (`matching`: mesmo valor, contas diferentes fora cartão, até 1 dia). Converte na mesma transação quando o par é único (`ambiguous: false`) com um lançamento já gravado, **as duas** descrições indicam transferência (termo de Pix/TED/DOC/transferência ou o nome da outra conta), o outro lado não está conciliado nem tem vínculo e nenhum saldo conferido mudaria (`recognizedTransfers`). Havendo sinal em algum lado mas faltando uma condição, o item entra como gasto ou renda e o par vai para `possibleTransfers`, com o motivo. Item sem par que fala em transferência vai para `unpairedTransfers`. Com datas diferentes, as duas pernas ficam na data da saída. Linhas com "mesma titularidade" ou "entre contas" continuam fora, como antes.

**Pagamento de fatura.** É a saída de conta com "pagamento de fatura" ou um Pix, TED ou boleto cuja contraparte (o trecho logo depois do primeiro " - ") é a própria instituição de um cartão do dono (marca do emissor ou do nome da conta, `lib/brands`). Nunca é gravada como gasto. Vira pagamento de verdade quando o motor de sugestões aponta uma fatura sem ambiguidade e o valor é o total em aberto, ou todas as possíveis são do mesmo cartão (parcial). Senão fica em `pendingCardPayments` com os cartões e faturas candidatos; use `pagar_fatura`. Pagamento já registrado: ver "Já registrado ou possível duplicado". O pendente traz o aviso de que o saldo da conta fica diferente do banco até usar `pagar_fatura`. Cartão com o dia conferido: fica pendente sem a liberação.

**Já registrado ou possível duplicado** (pagamento de fatura e perna de transferência).
- **Certo** (`duplicateEntries`, sem como forçar): mesma conta, valor e **mesmo dia**, e o existente ainda não foi consumido por outra linha. Consumido é o que tem `importHash`: ao reconhecer, a importação carimba o existente com a chave da linha, inclusive se conciliado (só rótulo). Cada existente absorve no máximo uma linha, também entre importações.
- **Possível** (fica de fora, confirmável): existente não consumido a ±1 dia; no mesmo dia já consumido por outra linha, vale a comparação de conteúdo e, no lote normalizado, `SAME_AMOUNT`. Confirmada, a linha segue o fluxo normal (pagamento reconhecido ou pendente; transferência).
- Consumido em outro dia não levanta suspeita: é outro movimento.

**Compra e estorno** (conta, não cartão). O estorno ganha `refundOfId` quando há uma só compra da mesma conta, de mesmo valor, no dia ou até 7 dias antes, cuja descrição ele contém, e essa compra não tem outro estorno possível (`domain/refund-pair.ts`; `linkedRefunds`). Sem categoria própria, ele acompanha a da compra nos relatórios e no orçamento, mesmo categorizada depois. Estorno importado antes da compra não é vinculado. Os que ficaram sem vínculo podem ser ligados depois pela rotina ou à mão (FC2-EX-22, [`ledger.md`](ledger.md)), inclusive quando a compra está conferida.
- Estorno em conta de cartão vira ajuste e não é vinculado a nenhuma fatura (comportamento do `importEntries`): o total da fatura no app fica maior que o do banco.
- OFX de cartão enviado para conta corrente é aceito (o OFX não chega ao use-case com o tipo da conta de origem).
- A conta de destino é resolvida pelo nome dentro do `importEntries`; duas contas que só diferem por maiúsculas se confundem.

## Contraparte que é o próprio dono (FC2-EX-21)

Vale para os três caminhos quando o [cadastro de identificadores](identificadores-do-dono.md) está preenchido; a regra de "bate" está lá. Linha que bate, em conta que não é cartão, **nunca** é gravada como gasto ou renda.

**Outra conta certa.** Candidatas: contas ativas do dono, fora cartões e a própria; se casou por CNPJ, só as PJ (tipo `BUSINESS` ou a de faturamento do perfil MEI); se casou por nome e a conta do arquivo é PJ, só as não PJ; se a linha cita um banco, a marca da conta (emissor ou nome) tem de ser a mesma. Banco citado e não reconhecido não casa com conta nenhuma. Ordem de decisão (`application/settle-own.ts`):

1. Perna de transferência já criada na conta (mesmo valor com sinal, **mesmo dia**, sem chave de importação, outra ponta aceita): a linha é "já existente" (`reason: TRANSFER_LEG`). A perna recebe a chave da linha e não absorve outra. A ±1 dia é possível duplicado.
1. A linha já está gravada nesta conta como gasto ou renda (mesmo dia, valor e descrição): não é duplicado simples. Vai para `possibleTransfers` (`ALREADY_RECORDED`, `written: false`), com o lançamento em `existing`; `forceDuplicates` não vale. O dono escolhe a conta e `convertTransactionId`: cria só a outra perna e converte as duas.
2. O outro lado já existe como gasto ou renda com cara de transferência: converte (um único par, outra conta candidata, sem conciliado, sem vínculo, sem mudar saldo conferido); senão lista em `possibleTransfers` (`written: false`) e a linha fica de fora.
3. Outra ponta no mesmo lote: um par só, com as duas chaves.
4. Uma única candidata sem lançamento de mesmo valor a ±1 dia: cria as duas pernas (`origin: identificador`).
5. Senão: `unpairedTransfers` com `written: false` e as contas; nada é gravado.

`transferAccounts` (tools: `contasDasTransferencias`) define a conta de uma linha sem par (`origin: escolha`); recusa cartão, a própria conta e conta de outro (`IMPORT_INVALID_TRANSFER_ACCOUNT`). Se a conta escolhida já tem lançamento de mesmo valor que seria a outra ponta (e não dá para reconhecer como transferência), a linha continua de fora (`OTHER_SIDE_EXISTS`) com o existente listado, até vir `convertTransactionId` (converte o existente; `converterLancamentoId` nas tools) ou `separate` (são dois movimentos; `doisMovimentos`).

**Período conferido.** Perna que entraria até a última conferência de qualquer das duas contas não é gravada sem a liberação.

**Sigilo.** Nas linhas que batem, o nome e o CNPJ viram "conta própria" no que é gravado e respondido (descrições, notas, `merge_log`, amostra de CSV). Em linha de arquivo, o identificador respondido é um apelido `proprio-...`; a chave de dedupe não muda. Sem cadastro, nada disso se aplica.

**Desfazer** o lote apaga as duas pernas que ele criou (`merge_log`: `TRANSFER_CREATED`).

**Conferidos (casos 3, 4 e 5).** Outro lado conciliado não é convertido; cartão conferido não recebe pagamento; estorno de compra conciliada não é vinculado (`possibleRefunds` / `estornosPossiveis`).

**Limites.** Cartão fica fora da regra (Pix no crédito segue como antes). Nome cortado pelo banco não casa. Uma transferência real repetida no mesmo dia e de mesmo valor de outra ainda não confirmada pelo arquivo desta conta é absorvida por ela (uma vez).

## Período conferido (FC2-EX-19)

Itens novos, não `PLANNED`, com data até a última conferência da conta vêm em `reconciledPeriodEntries` (`externalId`, `date`, `amountCents`, `description`, `account`, `reconciledUntil`) na prévia e na gravação. Sem liberação não são gravados (`skippedByReconciledPeriod`); os demais entram. Reenviar o mesmo lote com a liberação grava só os que faltavam. Ver [`reconciliacao.md`](reconciliacao.md).

## Toda linha tem um desfecho
Novo, duplicado, possível duplicado, transferência sem par ou possível, pagamento pendente, período conferido, ignorado ou erro (`failedEntries`; `linhasComErro` em `importar_arquivo`). Se a criação de um par falha, as duas linhas são listadas. `saldoDivergenteDoBanco` (`leftOutCents`) soma em módulo o que ficou de fora e não é duplicado certo: possíveis duplicados sem confirmação, pagamentos pendentes, transferências não gravadas, barrados por período conferido, erros e, em conta que não é cartão, movimentos ignorados por não serem gasto nem renda. É um teto: se o possível duplicado for mesmo repetido, o saldo não diverge por ele.

## Desfazer um lote (FC2-F4-07)
`undoImportBatch` apaga pelo ledger, um por transação, os lançamentos do lote; `dryRun` mostra a prévia. Vale para lote `PROCESSED` ou `PENDING` parado; depois fica `UNDONE`, e repetir não apaga nada. Se alguma exclusão falhar, o lote segue `PROCESSED`.

Também desfaz o que a própria importação converteu (registro em `merge_log`): apaga o pagamento de fatura que ela criou e recalcula a fatura; apaga a transferência e recria o lado que já existia como era, com id novo (`restored`/`voltaramAoQueEram`). Compra com estorno vinculado do mesmo lote sai junto com ele.

**Lote interrompido.** Cada conversão, par ou pagamento grava o `merge_log` na mesma transação do item (o matching com previstos grava logo depois). Se o processo cair, o lote fica `PENDING`: depois de 15 minutos sem gravação (nem lançamento novo), `desfazer_importacao` reverte o que consta nele; antes disso é recusado como "em andamento". Reenviar o mesmo lote também o fecha, sem perder o registro. Reimportar um lote desfeito o reabre com o registro vazio.

São mantidos, com o motivo: previsto que absorveu a linha importada (registro em `merge_log`, origem diferente de `IMPORT` ou criação anterior ao lote), conciliado, alterado à mão (`userLocked`), convertido em transferência ou pagamento de fatura, de série, e o que tem estorno, parcela ou aporte vinculado. Lançamento apenas revisado, sem alteração de campo, é apagado. Contas e categorias criadas pelo lote permanecem. Reimportar o mesmo arquivo depois recria o que foi apagado.

## Mapeamento de CSV salvo
Ao confirmar uma importação com mapeamento indicado pelo dono, ele é guardado por conta (`import_mappings`) com a assinatura do cabeçalho. A próxima planilha da conta com as mesmas colunas usa o salvo (aviso `SAVED_MAPPING`); colunas diferentes voltam ao reconhecimento automático. Sem cabeçalho, a assinatura é só a quantidade de colunas.

## Aviso de reimportação
A importação de arquivo avisa quando o mesmo conteúdo, ou a mesma conta com o mesmo período, já foi importado e não desfeito.

## Tools
`listar_importacoes`, `desfazer_importacao`, `listar_mapeamentos_de_csv` e `remover_mapeamento_de_csv` estão em `tools/domains/importacao.ts`; a ligação no registro é feita à parte.

### Ainda não existe
Inbox de revisão (FC2-F4-05). Vínculo de estorno em cartão pela importação.
