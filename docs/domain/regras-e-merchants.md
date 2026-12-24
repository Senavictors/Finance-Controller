---
estado: real
fonte: src/server/modules/rules/, src/server/modules/merchants/domain/clean-bank-description.ts, src/server/modules/tools/domains/regras.ts, src/server/modules/review/application/review-service.ts (tasks FC2-F4-03, FC2-EX-07)
ultima-revisao: FC2-EX-07 2026-12-24
---

# Limpeza de descrição e regras de categorização

## Limpeza
`cleanBankDescription(raw)` devolve `{ cleaned, display, stripped }`: remove prefixo de adquirente, parcela, data, domínio, país, UF, cidade e identificador final, sem nunca esvaziar. A chave do estabelecimento continua sendo `normalizeMerchantKey(cleaned)`. Prefixos e cidades em `merchants/domain/merchant-prefixes.ts`.

## Motor (`rules/domain/engine.ts`)
- Estágios `PRE`, `DEFAULT`, `POST`. Em cada um: regra do dono antes de aprendida, depois menor `priority`, depois a mais antiga.
- Em `DEFAULT`, a primeira que define categoria encerra o estágio. Em `PRE` e `POST` todas as que casam agem.
- Condições: árvore `all`/`any`/`not` sobre `merchantKey`, `rawDescription`, `accountId`, `kind`, `direction` e `amountCents` (valor sem sinal). Texto sem acento e sem diferenciar maiúsculas.
- Ações: `setCategory`, `setMerchant`, `addTags`, `excludeFromBudget`, `markReviewed` (só regra do dono). Nenhuma altera valor ou data.
- `userLocked` vence (ADR-024). Categoria arquivada ou de outro tipo (receita x despesa) é ignorada.
- Regex: até 200 caracteres, sem quantificador aninhado nem referência anterior, até 3 quantificadores, só em texto de até 300 caracteres.
- Limite de 200 regras ativas. JSON inválido no banco: a regra é ignorada com aviso.

## Onde age
- Importação (`importEntries`) e captura (`createFromDraft`): só preenchem categoria ausente (`categorySource = RULE`). Tags e "fora do orçamento" valem mesmo com categoria informada. Falha nas regras não impede a gravação.
- Retroativo (`applyRules`): só lançamentos sem categoria, pelo ledger como `SYSTEM`. Transferência e pagamento de fatura ficam fora.
- Conector: `listar_regras`, `criar_regra`, `atualizar_regra`, `excluir_regra`, `testar_regra`, `aplicar_regras`.

## "Sempre usar esta categoria" (revisão)
A condição candidata é o estabelecimento (`merchantKey`) ou, quando a chave é genérica, o trecho da contraparte (`rawDescription contains`). Duas camadas podem recusar a regra; nos dois casos a categoria fica só no lançamento revisado e o aviso chega à inbox e à tool `revisar_lancamento`.

1. Palavras genéricas (`rules/domain/generic-key.ts`): operação bancária, encargos, canais. Instituições e sufixos societários não bastam sozinhos para identificar uma contraparte.
2. Amplitude (`rules/domain/rule-breadth.ts`): a condição é avaliada contra os lançamentos dos últimos 12 meses, do mesmo tipo da categoria (sem transferências nem pagamento de fatura). Se pegar mais de 2 descrições limpas diferentes da original (números ignorados), a regra não é criada nem atualizada.

Limite: a amplitude só enxerga o histórico. Com pouco histórico, uma regra pode alcançar contrapartes que aparecerem depois.

## Ainda não existe
- Regra aprendida (2 de 3) e rejeições: faltam `Transaction.appliedRuleId` e `Rule.rejections`.
- Rotas `/api/rules`.
- `markReviewed` no retroativo (o ledger não altera `review`).
- Parcelas: a categoria aplicada depois muda o lançamento, não a `CardPurchase`.
