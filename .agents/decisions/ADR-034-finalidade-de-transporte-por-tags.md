---
id: ADR-034
title: Finalidade do transporte (trabalho ou pessoal) por tags, sem coluna nova
status: accepted
date: 2026-12-31
deciders: [Victor (dono do produto)]
related_tasks: [FC2-EX-37]
---

# ADR-034 — Finalidade do transporte por tags

## Contexto
Para calcular quanto cada dia presencial custa, o app precisa saber o que foi corrida de trabalho e o que foi pessoal. O extrato só traz o nome do aplicativo, então o dono marca. `Transaction.tags` já existe (texto livre, índice GIN) e é editável até em lançamento conciliado.

## Decisão
A finalidade fica nas tags `trabalho` e `pessoal` (`lazer` é lida como `pessoal`), e não numa coluna nova: a captura rápida, as regras, a importação e o conector já gravam tags. A leitura e a escrita passam por `purposeOf` e `withPurpose` (`transport/domain/purpose.ts`). Sem migration e sem carga retroativa.

## Alternativas consideradas
### Alternativa A — Coluna `purpose` (enum) em `transactions`
Vantagens: valor único garantido pelo banco e consulta simples. Desvantagens: migration, e cada porta de entrada (captura, regras, importação, conector) teria de ganhar o campo.

## Consequências
### Positivas
- Nenhuma mudança de schema; todas as portas de entrada já gravam a marca.
### Negativas
- O banco não impede as duas finalidades juntas: o domínio trata como "a marcar".
### Riscos
- Tag escrita com outro nome não é reconhecida e o gasto segue "a marcar".

## Plano de adoção
FC2-EX-37. O histórico fica "a marcar"; só o ciclo atual aparece na lista.

## Validação
Testes de `transport/domain` e `transport/application`.

## Revisão
Se surgir uma terceira finalidade ou um relatório pesado por finalidade.
