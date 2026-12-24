---
estado: real
fonte: src/app/(app)/mais/importar/, src/components/importar/ (task FC2-F4-06)
ultima-revisao: FC2-F4-07 2026-12-24
---

# Tela Importar (Mais > Importar)

Rota `/mais/importar`. Envia um extrato ou uma fatura (PDF, OFX ou CSV) para `POST /api/imports`, mostra a prévia e só grava depois da confirmação.

## Fluxo

1. **Conta**: contas ativas; cartão aparece como "Fatura do cartão", as demais como "Extrato da conta".
2. **Arquivo**: botão "Escolher arquivo" (no desktop, também arrastar e soltar). Limite de 4 MB verificado no navegador. Ao escolher, a prévia (`dryRun=true`) é pedida na hora.
   - PDF protegido: campo de senha.
   - CSV sem mapeamento: mapeador de colunas com até 5 linhas de amostra.
3. **Prévia**: tipo reconhecido, período, Novos, Já existentes, Sem categoria, Ignorados, Com erro, avisos e, em fatura, vencimento e total. "Importar N lançamentos" reenvia o mesmo arquivo com `dryRun=false`.
4. **Concluído**: quantidade importada, quantos ficaram sem categoria, "Ver lançamentos" e "Importar outro arquivo". O histórico é recarregado.

Abaixo do assistente fica o histórico dos últimos 10 lotes (tipo, conta, período, novos, já existentes e data).

Cada lote concluído tem "Desfazer" em dois passos: o primeiro toque pede a prévia (`POST /api/imports/<id>/undo`), o segundo ("Confirmar") apaga (`?dryRun=false`). Abaixo, "Colunas de CSV salvas" lista as contas com mapeamento, com "Remover" também em dois passos (`DELETE /api/imports/mappings/<accountId>`).

## Estados

`idle → fileSelected → previewing → needsPassword | needsMapping → previewReady → committing → done`, mais `error`. O reducer puro está em `src/components/importar/use-import-flow.ts`.

- Um erro mantém conta, arquivo e etapa; "Tentar de novo" repete a etapa que falhou. Falha ao gravar mantém a prévia na tela.
- Trocar conta, arquivo ou tipo descarta a prévia. Respostas de pedidos antigos são ignoradas.
- Em `PDF_LAYOUT_UNRECOGNIZED` e `FORMAT_NOT_RECOGNIZED` há um seletor do tipo de arquivo.

## Mensagens

A frase `error` do servidor tem prioridade; `import-messages.ts` tem uma reserva em pt-BR para cada código. Sem rede: "Sem conexão. Tente de novo.". Avisos repetidos são agrupados por código. `LOW_PARSE_CONFIDENCE` e `*_MISMATCH` viram o alerta "Alguns lançamentos podem estar errados. Revise com atenção.", sem bloquear.

## PDF experimental
O passo de arquivo diz "Prefira OFX ou CSV. A leitura de PDF é experimental." e a prévia de qualquer PDF mostra o aviso "Leitura de PDF é experimental", pedindo para conferir os números com o documento.

## CSV
Quando o servidor não reconhece as colunas, o mapeador usa o separador que o servidor detectou (`details.delimiter`); só cai em `;` se ele não vier. O servidor também diz se a primeira linha é cabeçalho (`details.hasHeader`) e quantas linhas de preâmbulo pular (`details.skipRows`): planilha sem cabeçalho não perde a primeira linha, e as colunas aparecem como "Coluna 1", "Coluna 2".

## Conclusão
Quando nada foi gravado, a tela não mostra sucesso: troca o ícone e o título para "Nenhum lançamento foi importado". Se o servidor recusou parte dos lançamentos, um alerta diz quantos.

## Privacidade

Arquivo e senha existem só em memória (estado React): nada de `localStorage`, `sessionStorage`, IndexedDB, cache, URL ou log. A senha é apagada ao concluir, ao ser recusada ou ao trocar de arquivo ou conta. Sair da tela antes de confirmar não grava nada.

## Fora desta versão

Envio para o Inbox de revisão e troca manual do tipo fora dos dois erros acima.
