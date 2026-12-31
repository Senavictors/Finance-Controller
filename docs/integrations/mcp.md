---
estado: real
fonte: src/app/api/mcp/route.ts, src/server/modules/tools/ (tasks FC2-EX-01, 02, 04, 11, 12, 14, 20, 21, 22, 24, 37 e 38); decisões em ADR-025, ADR-033, ADR-034 e ADR-035
ultima-revisao: 2026-12-31
---

# MCP (conector do Claude)

Endpoint `POST /api/mcp`: Streamable HTTP sem estado (cada POST devolve um JSON), JSON-RPC 2.0. `GET` e `DELETE` respondem 405. Versões aceitas: `2025-11-25`, `2025-06-18`, `2025-03-26`.

## Autenticação
`Authorization: Bearer <MCP_TOKEN>`, ou o token nos cabeçalhos `X-Auth-Token` ou `X-Api-Key` (com ou sem o prefixo `Bearer `), porque a tela de conector personalizado do Claude só oferece nomes de cabeçalho de uma lista aprovada. Sem a variável, ou com token diferente, a resposta é 401 (comparação em tempo constante; `src/server/auth/secrets.ts`). O proxy (`src/proxy.ts`) aplica a mesma checagem antes do handler. O usuário das tools é o único dono cadastrado.

## Variáveis
| Variável | Uso |
|---|---|
| `MCP_TOKEN` | Segredo do conector (gere um valor longo e aleatório) |
| `MCP_WRITE_ENABLED` | `true` publica as tools de escrita; qualquer outro valor deixa só leitura |

## Tools
| Tool | Tipo | O que faz |
|---|---|---|
| `resumo_financeiro` | leitura | Totais, mês a mês, categorias, contas, maiores gastos e diagnóstico do período |
| `listar_lancamentos` | leitura | Lançamentos do período com filtro por conta, categoria, texto e situação (`status`), `incluirForaDoOrcamento` e paginação por `cursor` |
| `listar_contas_e_categorias` | leitura | Nomes válidos para usar na importação |
| `importar_lancamentos` | escrita | Grava um lote normalizado (ver [`../domain/imports.md`](../domain/imports.md)); aceita `dryRun`, `forcarDuplicados` e `confirmarPossiveisDuplicados` |
| `atualizar_lancamento` | escrita | Corrige categoria, descrição, valor, data, situação (`CLEARED`, `PENDING` ou `PLANNED`; não marca como conferido), `postedDate`, `merchantId`, notas, tags e `kind`; conferido só aceita rótulos |
| `excluir_lancamento` | escrita, destrutiva | Apaga um lançamento |

Erros de regra voltam como resultado da tool com `isError: true` e mensagem em português; erro interno vira "Falha ao executar a tool." (sem detalhe).

### Tools por domínio (FC2-EX-02)

O conector é a interface principal do dono: toda função do app tem leitura, criação, alteração e exclusão por tool. São 117 tools (48 de leitura e 69 de escrita): as 6 da tabela acima e 111 de domínio, que ficam em `src/server/modules/tools/domains/`, cada uma com o seu `*-deps.ts` (ligação aos serviços) e teste. Regra do projeto: nenhuma função nova é concluída sem as tools correspondentes.

| Domínio | Arquivo | Tools |
| --- | --- | --- |
| Contas, categorias, lançamentos, saldo | `domains/contas.ts` | `listar_contas`, `criar_conta`, `atualizar_conta`, `reordenar_contas`, `arquivar_conta`, `excluir_conta`, `criar_categoria`, `atualizar_categoria`, `criar_lancamento`, `detalhar_lancamento`, `mover_lancamento_de_conta`, `criar_transferencia`, `listar_transferencias`, `excluir_transferencia`, `consultar_saldo`, `posicao_geral`, `conferir_saldo`, `listar_conferencias` |
| Cartões | `domains/cartoes.ts` | `resumo_do_cartao`, `listar_faturas`, `detalhar_fatura`, `listar_compras_parceladas`, `criar_compra_no_cartao`, `excluir_compra_no_cartao`, `pagar_fatura`, `mover_lancamento_de_fatura`, `estornar_compra_no_cartao`, `antecipar_parcelas`, `recalcular_faturas` |
| Planejamento | `domains/planejamento.ts` | `consultar_disponivel`, `listar_recorrencias`, `criar_recorrencia`, `atualizar_recorrencia`, `desativar_recorrencia`, `executar_rotina_de_recorrencias`, `listar_previstos_pendentes`, `confirmar_previsto`, `listar_metas`, `criar_meta`, `atualizar_meta`, `arquivar_meta`, `aportar_na_meta`, `reordenar_metas`, `converter_desejo_em_compra`, `consultar_orcamento`, `definir_flex`, `salvar_linha_de_orcamento`, `remover_linha_de_orcamento` |
| Dívidas, renda, MEI, captura | `domains/dividas-renda.ts` | `listar_dividas`, `criar_emprestimo`, `atualizar_emprestimo`, `encerrar_ou_excluir_emprestimo`, `pagar_parcela_de_emprestimo`, `simular_quitacao`, `custo_do_cheque_especial`, `listar_obrigacoes_pendentes`, `listar_regras_de_renda`, `criar_regra_de_renda`, `atualizar_regra_de_renda`, `excluir_regra_de_renda`, `registrar_presenca`, `projecao_de_renda`, `gerar_rendas_previstas`, `confirmar_renda`, `consultar_mei`, `atualizar_perfil_mei`, `lancar_por_texto`, `desfazer_lancamento_por_texto`, `listar_memoria_de_estabelecimentos` |
| Regras de categorização | `domains/regras.ts` | `listar_regras`, `criar_regra`, `atualizar_regra`, `excluir_regra`, `testar_regra`, `aplicar_regras` |
| Conciliação (previstos, transferências, pagamentos de fatura) | `domains/conciliacao.ts` | `sugerir_transferencias_e_pagamentos`, `aplicar_sugestao_de_transferencia`, `aplicar_sugestao_de_pagamento_de_fatura`, `casar_lancamento_com_previsto` |
| Relatórios | `domains/relatorios.ts` | `relatorio_fluxo_de_caixa`, `relatorio_must_need_want`, `relatorio_juros_pagos` |
| Conferência de saldo (trava e desfazer) | `domains/conferencia.ts` | `desfazer_conferencia`, `listar_suspeitos_da_conferencia`, `listar_lancamentos_travados` |
| Importações | `domains/importacao.ts` | `situacao_dos_identificadores_do_dono`, `importar_arquivo`, `listar_importacoes`, `desfazer_importacao`, `listar_mapeamentos_de_csv`, `remover_mapeamento_de_csv` |
| Fila de revisão | `domains/revisao.ts` | `listar_para_revisao`, `resumo_da_revisao`, `revisar_lancamento`, `revisar_em_lote`, `adiar_revisao` |
| Ritual semanal | `domains/ritual.ts` | `consultar_ritual` |
| Estornos e reembolsos | `domains/estornos.ts` | `sugerir_vinculos_de_estorno`, `aplicar_vinculos_de_estorno`, `vincular_estorno`, `desvincular_estorno` |
| Análises de recorrência | `domains/recorrencias.ts` | `sugerir_recorrencias`, `resumo_das_recorrencias`, `dispensar_sugestao_de_recorrencia`, `desfazer_dispensa_de_recorrencia` |
| Transporte | `domains/transporte.ts` | `consultar_transporte`, `marcar_finalidade_de_transporte` |
| Visões (análise e plano) | `domains/visoes.ts` | `analise_detalhada`, `relatorio_por_categoria`, `consultar_plano`, `listar_categorias` |

### Transporte (FC2-EX-37)

Regras em [`../domain/transporte.md`](../domain/transporte.md) e ADR-034; as tools usam os mesmos casos de uso da tela Hoje.

| Tool | Argumentos | Resposta |
| --- | --- | --- |
| `consultar_transporte` | nenhum | `hoje`, `ciclo`, `teto`, `situacao` (`OK`, `WARN` ou `OVER`), `gasto`, `gastoHoje`, `resta`, `porFinalidade` (`trabalho`, `pessoal`, `aMarcar`), `diasPresenciais`, `porDiaPresencial`, `mediaPorDiaDeTrabalho`, `diasQueCabem`, `mediaParcial`, `quantidadeAMarcar` e `gastos` (`id`, `data`, `descricao`, `valor`, `finalidade`, `sugestao`), em reais |
| `marcar_finalidade_de_transporte` | `ids` (1 a 100) e `finalidade` (`trabalho`, `pessoal` ou `null`) | `finalidade` e `alterados` (`id`, `finalidadeAnterior`), tudo ou nada |

A escrita muda só as tags: não passa pela trava de período conferido e não tem `clientRequestId`, porque repetir a mesma marcação não regrava. `sugestao` nunca vira marcação sem o dono dizer a finalidade. Em `importar_lancamentos`, `tags` aceita `trabalho` ou `pessoal` em gasto de transporte.

### Limites do ciclo (FC2-EX-38)

Regras em [`../domain/flex.md`](../domain/flex.md) e ADR-035. Nenhuma tool nova. Valores em reais.

**Regra de uso.** Para "posso gastar com X?", vale o limite de X (`cabe`); sem limite próprio, o de "Lazer e outros". `podeGastar` é o total do ciclo. Depois de registrar um gasto, o agente diz ao dono o restante de cada limite que veio em `limitesDoCiclo.mudaram`.

`consultar_orcamento` e `consultar_disponivel` trazem `limites`:

```json
"limites": {
  "itens": [
    {
      "nome": "Restaurantes",
      "categoria": "Restaurantes",
      "dentroDe": "Comida fora",
      "limite": 400,
      "gasto": 380,
      "restante": 20,
      "cabe": 20,
      "percentual": 95,
      "ritmo": 1.84,
      "situacao": "WARN"
    }
  ],
  "reservado": 1500,
  "acimaDoFlex": 0,
  "oQueEntraEmLazerEOutros": [{ "categoria": "Cinema e shows", "gasto": 700 }]
}
```

| Campo | Significado |
| --- | --- |
| `itens` | Limites principais na ordem das linhas, cada um seguido dos sublimites; o restante do Flex por último (`categoria: null`, ausente com Flex zero) |
| `dentroDe` | Nome do limite da mãe; `null` no limite principal |
| `restante`, `cabe` | `limite - gasto` (pode ser negativo) e o mesmo limitado pelo que cabe no limite da mãe |
| `percentual`, `ritmo`, `situacao` | Como em `watchlist`; `ritmo` `null` com limite zero; `OK`, `WARN` ou `OVER` |
| `reservado`, `acimaDoFlex` | Soma dos limites principais e quanto ela passa do Flex |
| `faltaCobrir` | Só em `consultar_disponivel`: quanto os restantes passam do livre |

Em `consultar_orcamento`, cada item de `linhas` ganhou `restante` e `dentroDe` (`restante` é `null` onde `gasto` é `null`). `totais.flexPlanejadoNasLinhas`, nela e em `definir_flex`, é o `reservado`: não conta o sublimite de novo nem linha Flex sem categoria.

**`limitesDoCiclo`.** Acrescentado à resposta de `criar_lancamento`, `lancar_por_texto`, `criar_compra_no_cartao`, `excluir_compra_no_cartao`, `estornar_compra_no_cartao`, `antecipar_parcelas`, `importar_lancamentos`, `importar_arquivo`, `desfazer_importacao`, `desfazer_lancamento_por_texto`, `atualizar_lancamento`, `excluir_lancamento`, `revisar_lancamento`, `revisar_em_lote`, `confirmar_previsto`, `casar_lancamento_com_previsto`, `vincular_estorno`, `desvincular_estorno` e `aplicar_vinculos_de_estorno`.

- `{ "mudaram": [ ... ] }`: só os limites em que o teto, o gasto ou o `cabe` mudou, com os campos de `itens` e `diferencaNoGasto` (pode ser 0 num sublimite cujo `cabe` mudou pela mãe).
- Nada mudou: `{ "mudaram": [], "motivo": "O lançamento não conta nos limites deste ciclo." }`. É também a resposta da repetição com o mesmo `clientRequestId`, porque o bloco é lido na hora.
- `null`: a escrita foi feita, mas a leitura dos limites falhou; consulte `consultar_orcamento`.
- Ausente em simulação (`dryRun`, inclusive quando é o padrão) e quando a escrita falha.

### Argumentos acrescentados na FC2-EX-14

| Tool | Argumentos |
| --- | --- |
| `criar_lancamento` | `kind` aceita também `fee`, `interest` e `adjustment` (com sinal); `tags`, `postedDate`, `merchantId`. Não aceita conta de cartão |
| `listar_contas` | `includeArchived`, `excludeBusiness` |
| `criar_conta`, `atualizar_conta` | `networkKey`, `colorKey`, `icon` |
| `atualizar_categoria` | `sortOrder`, `archived` |
| `criar_recorrencia`, `atualizar_recorrencia` | `amountTolerancePct`, `dayTolerance`, `merchantId` |
| `listar_para_revisao` | `limit`, `offset` |
| `criar_compra_no_cartao` | `merchantId` |
| `criar_transferencia` | `tags` |
| `importar_arquivo`, `importar_lancamentos` | `forcarDuplicados` |

Removido: `atualizar_lancamento` não aceita mais `status: "RECONCILED"`. Conferir é só por `conferir_saldo`, que é o que `desfazer_conferencia` consegue destravar.

### Campos de resposta acrescentados na FC2-EX-14

- `consultar_disponivel`: `cashSeries` (`data`, `saldo`, `eventos`), `pisoDoSaldo` e `overdraftUse` (`conta`, `usado`, `limite`), em reais.
- `listar_dividas`: `contaId`, `conta`, `categoriaId`, `categoria`, `notas`, `multaPorAtraso`, `jurosDeMoraMensal` e `contratadoEm`.

### Estornos e reembolsos (FC2-EX-22)

Regra e validações em [`../domain/ledger.md`](../domain/ledger.md). Para ligar antigos: `sugerir_vinculos_de_estorno`, mostrar a lista ao dono e só então `aplicar_vinculos_de_estorno` com `dryRun: false` (o padrão é `true`). `pares` limita a gravação a `[{ estornoId, gastoId }]`; a resposta lista o que foi ligado e o recusado, com o motivo. A sugestão e a simulação devolvem também `reembolsosDeEmpresa: [{ reembolso, gasto, motivo }]` (`motivo`: `unico-gasto-do-valor`, `nome-da-empresa` ou `mesma-contraparte-mesmo-dia`), que só grava quando o par vem em `pares`, como parte; dúvidas entram em `duvidosos` (`varios-gastos` ou `gasto-disputado`) e os sem gasto em `semPar`. `reembolsosALigar` (`reembolso`, `origem`: `empresa`, `pessoa` ou `indefinido`, `valorLigado`, `faltaLigar`) lista os que têm sobra. Reembolso de `pessoa` nunca passa pela rotina; o `indefinido` só passa no par sugerido por `mesma-contraparte-mesmo-dia` (um único gasto da mesma conta, valor, dia e contraparte). Nos demais, o dono escolhe o gasto e a ligação é `vincular_estorno`. Nada é vinculado sem aprovação do dono.

Reembolso dividido. Valores de entrada em centavos; respostas em reais.

| Tool | Argumentos | Resposta |
| --- | --- | --- |
| `vincular_estorno` | `estornoId` e um dos dois: `partes: [{ gastoId, valorCents }]` (só reembolso; substitui o conjunto) ou `gastoId` com `valorCents` opcional (cria ou altera só a parte dele; sem valor, o máximo que cabe) | com `gastoId`: `ok`, `estornoId`, `gastoId`, `jaExistia`, `valorDaParte`, `faltaLigar`, `aindaCabeNoGasto`; com `partes`: `ok`, `estornoId`, `jaExistia`, `partes` (`gastoId`, `valor`), `valorLigado`, `faltaLigar` |
| `desvincular_estorno` | `estornoId`, `gastoId` opcional (só a parte dele; sem ele, tudo) | `ok`, `estornoId`, `gastoIdAnterior`, `gastosDesligados` |

No estorno comum vale `gastoId`, pelo valor inteiro; `valorCents` diferente ou mais de uma parte são recusados.

Campos acrescentados (nenhum foi removido):

| Tool | Campos |
| --- | --- |
| `listar_lancamentos` | por linha: `papel` (`estorno` ou `reembolso`), `gastoOriginal` (`id`, `data`, `descricao`, `valor` do gasto) e `estornoDeId` (id); no dividido, o gasto mais antigo, e os dois ausentes sem parte, no reembolso `partes` (`gastoId`, `data`, `descricao`, `conta`, `valor` da parte), `valorLigado` e `faltaLigar`, no gasto `estornos` (`id`, `data`, `valor` da parte, `papel`), `situacaoDeEstorno` (`estornado` ou `estornado-em-parte`), `valorDevolvido`, `valorQueFicou`; na resposta: `totalRenda`, `totalEstornosEReembolsos`; argumento `tipoDeEntrada` (`renda` ou `estornos-e-reembolsos`) |
| `detalhar_lancamento` | `papel`, `gastoOriginal`, no reembolso `partes`, `valorLigado`, `faltaLigar`, `estornos`, `situacaoDeEstorno`, `valorDevolvido`, `valorQueFicou`; `estornoDeId` (id; no dividido, o gasto mais antigo, ou nulo); `estornoDe` é o nome já publicado do mesmo id e continua igual |
| `resumo_financeiro` | `estornosEReembolsos` nos totais |
| `relatorio_fluxo_de_caixa` | `renda` e `estornosEReembolsos` (totais e meses); `entrou` não mudou |
| `listar_para_revisao` | `papel` |

Em `listar_lancamentos`, `soma` pode diferir da soma das linhas quando há reembolso dividido ou devolução de gasto fora do orçamento.

### Análises de recorrência (FC2-EX-24)

Critérios em [`../domain/recorrencias.md`](../domain/recorrencias.md). Nenhuma das quatro tools altera lançamento, série, dívida ou fatura; a única gravação é a lista de sugestões dispensadas. Valores em reais.

- `sugerir_recorrencias` (sem argumentos): `hoje`, `sugestoes`, `jaCadastradas` (com `casouCom`: `motivo`, `id`, `nome`) e `dispensadas` (`chave`, `dispensadaEm`, `sugestao` ou nulo). Criar é por `criar_recorrencia`, só com aprovação do dono.
- `resumo_das_recorrencias` (sem argumentos): o mesmo cálculo da tela (`recurrenceOverview`), com `saudeDasRecorrencias` (`em-dia`, `parou`, `sem-dados`, `mudou-de-valor`) e `saude` nos itens que têm `serieId`.
- `dispensar_sugestao_de_recorrencia` e `desfazer_dispensa_de_recorrencia` (`chave`): escrita; chave desconhecida é erro.

A tela usa `GET /api/recurring/insights` (`{ overview, health, suggestions }`, em centavos) e `POST`/`DELETE /api/recurring/suggestions/dismissal` (`{ chave }`, 404 se desconhecida). Essas rotas exigem sessão; o token do conector não vale nelas.

### Período conferido (FC2-EX-19)

Mudar o saldo que a conferência compara, numa data até a última conferência da conta, é recusado. Em conta comum contam `CLEARED` e `RECONCILED` (criar, mudar ou excluir um `PENDING` é livre, mas efetivá-lo ou voltar um efetivado para pendente exige liberação). Em cartão conta também `PENDING`. `PLANNED` fica sempre de fora, mesmo em cartão. Tabela completa em [`../domain/reconciliacao.md`](../domain/reconciliacao.md). Aceitam `permitirPeriodoConferido` (booleano, padrão `false`): `criar_lancamento`, `atualizar_lancamento`, `excluir_lancamento`, `mover_lancamento_de_conta`, `criar_transferencia`, `excluir_transferencia`, `criar_compra_no_cartao`, `excluir_compra_no_cartao`, `pagar_fatura`, `mover_lancamento_de_fatura`, `estornar_compra_no_cartao`, `antecipar_parcelas`, `aplicar_sugestao_de_transferencia`, `aplicar_sugestao_de_pagamento_de_fatura`, `casar_lancamento_com_previsto`, `pagar_parcela_de_emprestimo`, `confirmar_renda`, `confirmar_previsto`, `aportar_na_meta`, `converter_desejo_em_compra`, `lancar_por_texto`, `importar_lancamentos` e `importar_arquivo`.

Erro (`isError: true`):

```text
A conta "sintetico-conta" foi conferida até 2026-12-20. Este lançamento muda o saldo já conferido. Confirme com o dono e reenvie com permitirPeriodoConferido=true; depois refaça a conferência com conferir_saldo.
```

Bloco acrescentado à resposta quando um saldo conferido muda (diferença em reais, no saldo da data conferida):

```json
"periodoConferido": {
  "aviso": "O saldo já conferido mudou. Refaça a conferência com conferir_saldo.",
  "contas": [{ "conta": "sintetico-conta", "conferidaAte": "2026-12-20", "diferencaNoSaldo": -12.5 }]
}
```

O bloco também pode vir, sem recusa, de `desfazer_importacao`, `desfazer_lancamento_por_texto`, `executar_rotina_de_recorrencias`, `criar_recorrencia` e `atualizar_recorrencia`. A repetição idempotente (`jaExistia: true`) não o repete.

Na importação os itens do período não geram erro: `importar_lancamentos` traz `reconciledPeriodEntries`, `reconciledPeriodTotal`, `skippedByReconciledPeriod` e `reconciledPeriodNotice`; `importar_arquivo` traz `noPeriodoConferido`, `totalNoPeriodoConferido` e `foraPorPeriodoConferido`. As listas têm no máximo 100 itens. Os demais itens são gravados. Na simulação, um duplicado forçável que mudaria o saldo conferido também é listado, com `needsForce` (`precisaForcar` em `importar_arquivo`): para gravá-lo são necessários `forcarDuplicados` **e** `permitirPeriodoConferido`.

### Importação por arquivo

`importar_arquivo` recebe `account`, `contentBase64` (até 3 MB), `filename`, `kind`, `mapping`, `saveMapping` e `dryRun` (padrão `true`: nada é gravado). A resposta traz `novos`, `jaExistentes`, `duplicados` (com `identificador` e `podeForcar`), `possiveisDuplicados` (não são gravados sem confirmação) e, na gravação, `loteId`, que `desfazer_importacao` aceita. O critério de duplicado está em [`../domain/imports.md`](../domain/imports.md). Não há campo de senha: PDF protegido só é importado pela tela.

### Duplicados e reenvio

**Forçar.** A simulação lista os duplicados. Se algum for compra legítima repetida, reenvie o mesmo conteúdo com `forcarDuplicados: ["..."]`: em `importar_arquivo`, o `identificador` de `duplicados` com `podeForcar: true`; em `importar_lancamentos`, o `externalId` de `duplicateEntries` com `forceable: true`. Item reconhecido pela chave de importação (reenvio do mesmo item) nunca é forçado, então repetir a chamada não grava outra cópia. Se o conteúdo já tinha um lote, os forçados vão para um lote novo, e desfazê-lo não apaga o original.

**Possível duplicado.** Mesmo valor no dia com outra descrição, ou soma de lançamentos do dia: não é gravado. Para gravar, reenvie com `confirmarPossiveisDuplicados: ["identificador"]`, nas duas tools.

**Reconhecimento (FC2-EX-20).** As duas tools respondem `foraPorPossivelDuplicado`, `possiveisDuplicados`, `transferenciasReconhecidas`, `transferenciasPossiveis`, `transferenciasSemPar`, `pagamentosDeFaturaReconhecidos`, `pagamentosDeFaturaPendentes` e `estornosVinculados`; `importar_arquivo` também `linhasDeixadasDeFora`, e `desfazer_importacao`, `voltaramAoQueEram`. Regras em [`../domain/imports.md`](../domain/imports.md).

**O que fica de fora e o que libera.** As descrições das duas tools são curtas (até 1.200 caracteres); o detalhe está aqui e em [`../domain/imports.md`](../domain/imports.md). Simular primeiro.

| Fica de fora por padrão | Libera |
|---|---|
| duplicado por conteúdo (`podeForcar`/`forceable`) | `forcarDuplicados` |
| `possiveisDuplicados` (mesmo valor, soma do dia, pagamento ou perna em data vizinha) | `confirmarPossiveisDuplicados` |
| `transferenciasSemPar` e `transferenciasPossiveis` com `gravado: false` | `contasDasTransferencias` |
| período conferido | `permitirPeriodoConferido` |
| `pagamentosDeFaturaPendentes` | `pagar_fatura` |

- `contasDasTransferencias` aceita por item `converterLancamentoId` (lançamento de `lancamentosExistentes` que vira uma das pontas) ou `doisMovimentos: true`. Sem um dos dois, conta que já tem o valor continua de fora; linha já gravada como gasto ou renda só se resolve com `converterLancamentoId` (ou `doisMovimentos`), nunca com `forcarDuplicados`.
- `possiveisDuplicados` vem 100 por vez, com `totalPossiveisDuplicados`, `haMaisPossiveisDuplicados` e `instrucaoPossiveisDuplicados`; a próxima página é `offsetPossiveisDuplicados` na simulação. Confirmar um identificador não listado funciona.
- `importar_arquivo` traz `linhasComErro`; `importar_lancamentos`, `failedEntries`.
- `saldoDivergenteDoBanco` soma tudo que ficou de fora sem ser duplicado certo (teto, ver imports.md).
- `desfazer_importacao` aceita também lote `PENDING` parado há 15 minutos.

**Contraparte é o dono (FC2-EX-21).** `importar_arquivo` e `importar_lancamentos` aceitam `contasDasTransferencias: [{ identificador, conta }]` (opcional). Respostas ganham `saldoDivergenteDoBanco` (reais, soma em módulo do que ficou de fora), `estornosPossiveis`, `origem` em `transferenciasReconhecidas`, `gravado` e `oQueFazer` em `transferenciasPossiveis`, `direcao`, `gravado`, `contasCandidatas`, `motivo` e `oQueFazer` em `transferenciasSemPar`, `aviso` e `oQueFazer` em `pagamentosDeFaturaPendentes` e `motivo` em `duplicados`. `situacao_dos_identificadores_do_dono` (leitura) devolve só `configurado`, `quantidadeDeNomes`, `quantidadeDeCnpjs` e a instrução; não há escrita pelo conector: o cadastro é preenchido só na tela ([`../domain/identificadores-do-dono.md`](../domain/identificadores-do-dono.md)).

**Nada novo gravado.** `loteId` (em `importar_lancamentos`, `batchId`) vem `null`, com `aviso` (`notice`). Se o mesmo conteúdo já tinha lote não desfeito, `loteAnteriorId` (`previousBatchId`) o aponta, só como informação. `importar_lancamentos` não tem `clientRequestId`: a idempotência é `source` + `externalId`.

### Cuidados conhecidos

**Repetição de chamada (FC2-EX-04).** Em timeout ou erro de rede o agente tende a repetir. As escritas abaixo aceitam `clientRequestId` (opcional, 8 a 200 caracteres, um UUID novo por operação): repetir com o mesmo valor devolve o resultado original com `jaExistia: true`.

- `criar_compra_no_cartao`, `pagar_fatura`, `estornar_compra_no_cartao`, `antecipar_parcelas`
- `criar_emprestimo`, `pagar_parcela_de_emprestimo`, `criar_regra_de_renda`
- `criar_recorrencia`, `criar_meta`, `aportar_na_meta`
- `criar_conta`, `criar_categoria`, `criar_regra`
- Já tinham mecanismo próprio: `criar_lancamento`, `criar_transferencia` (até 100 caracteres) e `lancar_por_texto` (UUID).

Como funciona (`src/server/modules/idempotency/`, tabela `idempotency_keys`, chave única por usuário, operação e `clientRequestId`):

- Sem `clientRequestId` nada muda: repetir a chamada pode duplicar.
- A chave é reservada antes da escrita. Uma segunda chamada simultânea é recusada com aviso, sem gravar.
- Se a escrita falhar, a chave é liberada. Se o processo morrer no meio, a chave fica reservada e a repetição é recusada: confira pela listagem antes de usar outro valor.
- A repetição devolve o retorno guardado no momento da criação, não o estado atual do registro, e não confere se os demais argumentos mudaram.
- Operações que gravam em mais de um passo (recorrência, regra de renda) podem falhar depois de gravar parte; nesse caso a chave é liberada, então confira a listagem antes de repetir após um erro.

**Fatura: cobrado e previsto (FC2-EX-11).** Em `resumo_do_cartao`, `listar_faturas`, `detalhar_fatura` e nas demais respostas com fatura, `total` e `emAberto` contam só o já cobrado (parcelas de compras feitas incluídas). O campo `previstoAteFechamento` soma as recorrências do cartão ainda não cobradas, que não entram neles nem no limite usado; em `detalhar_fatura` cada lançamento traz `previsto`. `pagar_fatura` aceita até o `emAberto`.

**Conferidos.** Lançamento conferido (`RECONCILED`) só aceita rótulos em `atualizar_lancamento` (tipo e data de compensação inclusive são recusados) e não é excluído; isso não é liberado por parâmetro, só por `desfazer_conferencia`. Além disso há a trava por período (acima): `criar_lancamento` que mude o saldo conferido é recusado sem `permitirPeriodoConferido`.

**Limite do cartão.** `usado` é a dívida real, mesmo acima do limite; `disponivel` fica 0 e `acimaDoLimite` mostra quanto passou.

**Outros.** Não há exclusão definitiva de categoria nem de regra de renda, só arquivamento. Conta com lançamentos só pode ser arquivada.

**Saldo inicial de cartão (FC2-EX-12).** Em `criar_conta`, `openingBalanceCents` negativo de um cartão entra na fatura aberta como "Saldo anterior" (conta no total, no em aberto e no limite usado; não é gasto). Informe só a dívida que não será lançada nem importada depois, senão o valor dobra. `dividaDeCartoes` (`posicao_geral`) é o saldo devido hoje e não o limite usado.

## Como ligar no Claude
1. Em produção, defina `MCP_TOKEN` e `MCP_WRITE_ENABLED=true`.
2. No Claude: Configurações > Conectores > Adicionar conector personalizado.
3. URL: `https://<seu-dominio>/api/mcp`.
4. Método de login: "Sem login". Em "Adicionar cabeçalho extra", escolha `x-auth-token` e cole o valor de `MCP_TOKEN`.
5. Peça ao Claude: "liste minhas contas e categorias no Finance Controller" para testar.

## Limites
Corpo de até 4 MB; até 2000 lançamentos por lote; até 20 mensagens por lote JSON-RPC.
