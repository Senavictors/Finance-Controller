---
estado: real
fonte: src/server/modules/owner-identifiers/, src/server/modules/imports/domain/owner-match.ts (task FC2-EX-21)
ultima-revisao: 2026-12-27
---

# Identificadores do dono

Nome (e variações) e CNPJ do MEI, para a importação reconhecer transferência entre contas próprias. CPF não é pedido.

## Onde fica
Tabela `memories`, chave reservada `owner-identifiers`, `scope: system`, valor `{ names, cnpjs }` (CNPJ só com dígitos). O único código que lê ou escreve a tabela é `owner-identifiers/infra/prisma-repository.ts` (um teste falha se outro passar a fazê-lo). Não entra em tool, bot, agente nem prompt. Quem for criar uma memória genérica deve filtrar essa chave.

## Quem preenche
Só o dono, na tela **Mais → Meus identificadores** (`GET`, `PUT` e `DELETE /api/owner-identifiers`, com sessão). Até 10 nomes de 3 a 120 caracteres e 5 CNPJs com dígitos verificadores válidos. Pela rota, salvar tudo vazio remove. Na tela, lista vazia só pelo botão Remover, e se a carga falha os campos, Salvar e Remover ficam desabilitados até recarregar. O conector só lê a contagem (`situacao_dos_identificadores_do_dono`).

## Quando a linha bate
Só em linha que fala em transferência (Pix, TED, DOC, "transf...", "mesma titularidade", "entre contas"), comparando o texto original do banco, antes da remoção de dados sensíveis:

- **CNPJ**: um CNPJ da linha, com ou sem pontuação, é igual a um cadastrado.
- **Nome**: um trecho da linha (separado por " - "), tiradas as palavras de transferência do começo, datas e números das pontas, documentos e a raiz de um CNPJ cadastrado, é igual a um nome cadastrado, ignorando caixa, acentos, pontuação e espaços.

Nunca por pedaço: "Titular" não casa com "Titular da Silva Ltda"; para casar, cadastre também o nome maior. Sufixo societário no trecho seguinte ("Titular - ME", MEI, EPP, LTDA, EIRELI, S.A.) indica outra entidade: não casa por nome, só por CNPJ. Razão social com raiz de CNPJ na frente só casa com o CNPJ cadastrado.

O que a importação faz com a linha: [`imports.md`](imports.md).
