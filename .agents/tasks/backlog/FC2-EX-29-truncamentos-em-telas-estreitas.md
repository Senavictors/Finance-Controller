---
id: FC2-EX-29
title: Textos e valores cortados em telas de 320 a 412 px
status: backlog
type: bug
owner: telas-produto
depends_on: [FC2-EX-26]
created_at: 2026-12-29
updated_at: 2026-12-29
affected_modules: [cartoes, lancamentos, inbox, contas, relatorios, analise, planejar]
related_use_cases: []
related_adrs: [ADR-017, ADR-018]
---

# FC2-EX-29 — Textos e valores cortados em telas de 320 a 412 px

## Contexto
Achado da rodada de testadores com persona de 2026-12-29 (ambiente sintético da FC2-EX-25, ver `docs/ui/testadores.md`). As capturas ficam fora do Git, em `web-agent-testers/runs/<persona>/` na máquina do dono; aqui entram só descrições de layout e comportamento. Achados de agente não são determinísticos: a primeira etapa de toda task é reproduzir.

## Problema
Em celular, vários textos são cortados a ponto de perder a informação:
- Cartões, "Próximas faturas": o vencimento vira "vence 05/0…" em todas as linhas, espremido pela coluna de valores (conferido em captura, 412 px).
- Lançamentos (320 px): os três totais do topo aparecem com reticências; descrições viram duas palavras; o título da tela vira "Lançamen…"; o mês quebra em duas linhas; o placeholder da busca é cortado.
- Inbox (320 px): o título do item em revisão vira "Lançamento s…", e a pessoa revisa sem ver o que é.
- Contas (360 px): o título "Contas" vira "Co…", espremido pelos botões do topo; nomes de conta cortados; as ações "Conferir saldo", "Editar" e "Arquivar" quebram em duas linhas.
- Relatórios: a fileira de períodos abre sem mostrar o chip ativo; na lista mensal o sinal de menos fica numa linha e o valor na seguinte.
- Análise ("Maiores gastos") e Planejar (recorrências, atrasados): nomes cortados sem forma de ler o texto inteiro.
Os itens de Cartões e Relatórios foram conferidos em captura; os demais são relato de testador.

## Objetivo
Em 320 px ou mais, nenhuma informação essencial (valor, data, título da tela, descrição do item em revisão) é cortada; o que for truncado tem como ser lido inteiro.

## Fora de escopo
- O valor em destaque das telas (FC2-EX-26).
- Desktop (FC2-EX-32).

## Comportamento atual
Linhas com colunas de largura fixa ou sem `min-width: 0`, títulos em linha única disputando espaço com botões. Ver `src/app/(app)/cartoes/_components/cards-view.tsx` e as telas em `src/app/(app)/lancamentos`, `mais/contas`, `mais/relatorios`, `mais/analise`, `planejar`.

## Comportamento esperado
- Datas e valores nunca truncam: quem cede é a descrição, que quebra em até duas linhas antes de usar reticências.
- Título da tela nunca trunca: em telas estreitas, os botões do topo cedem (menu) ou o título vai para a própria linha.
- Item em revisão na Inbox mostra a descrição inteira (quebra de linha).
- Chip ativo de período fica visível ao abrir (rolado para a vista).
- Sinal e valor não se separam (`white-space: nowrap` no valor).

## Critérios de aceitação
- [ ] CA-01: cada item da lista do Problema reproduzido ou descartado, com registro.
- [ ] CA-02: em 320, 360 e 412 px, datas, valores e títulos de tela aparecem inteiros nas telas citadas.
- [ ] CA-03: descrições longas do seed (as de estresse) ficam legíveis por inteiro em pelo menos um lugar (linha expandida, detalhe ou quebra).
- [ ] CA-04: nenhuma rolagem lateral nova.
- [ ] CA-05: `npm run lint`, `npm test`, `npx next build` passam.

## Impacto técnico
### Backend
Nenhum.
### Frontend
Telas citadas; se o ajuste couber no `list-row`, pedir ao `ui-design-system` em vez de duplicar.
### Banco de dados
Nenhum.
### Integrações
Nenhuma.
### Segurança
Nenhum.

## Plano de implementação
- [ ] Etapa 1: reproduzir em 320, 360 e 412 px.
- [ ] Etapa 2: Cartões e Relatórios (conferidos).
- [ ] Etapa 3: Lançamentos, Inbox, Contas, Análise, Planejar.

## Estratégia de testes
- [ ] Manual: três larguras, com o seed sintético.
- [ ] E2E: opcional, só se o Playwright entrar no projeto.

## Regras de negócio
- RN-01: só tokens `--fc-*` e primitivos de `src/components/fc/` (Constituição, ADR-018); nenhum valor literal de cor, raio, sombra ou duração.
- RN-02: nenhuma mudança de regra financeira, schema ou contrato de API fora do que a task declara.
- RN-03: verificação visual sempre no ambiente sintético (`npm run testers:db` e `npm run testers:dev`, porta 3110), nunca com dados reais em captura versionada.

## Riscos e rollback
Mudanças visuais isoladas; reverter o commit restaura o estado anterior.

## Registro de execução
### Alterações realizadas
### Arquivos principais
### Decisões
### Divergências
### Pendências

## Validação
Comandos e resultados.

## Handoff
Link para o handoff ativo, quando aplicável.
