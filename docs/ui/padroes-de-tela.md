---
estado: planejado
fonte: docs/product/especificacao-fc2.md
ultima-revisao: 2026-12-31
---

# Padrões de tela

Layout e hierarquia das telas do 2.0, em 390×844 com gutter de 18px. Estrutura geral: conteúdo rolável, TabBar de vidro fixa embaixo, FAB de captura central, safe areas respeitadas. As jornadas estão em [`../product/fluxos-ux.md`](../product/fluxos-ux.md); os componentes em [`componentes.md`](componentes.md). Valores abaixo são fictícios.

```text
+---------------------------+
| status bar (safe area)    |
| título / ação (Mais)      |  cabeçalho curto
|---------------------------|
| bloco 1: foco da tela     |  1 número ou 1 pergunta
| bloco 2: ação / alerta    |
| bloco 3..n: listas, cards |  rola
|---------------------------|
| TabBar + FAB (safe area)  |
+---------------------------+
```

Hierarquia comum: foco (hero ou resumo) → o que exige ação (vencimentos, inbox) → detalhe (listas, gráficos) → histórico. Seções começam por um caption em `--fc-text-caption`.

## Telas estreitas (320 a 412 px)

Estado: implementado (FC2-EX-29). Quando falta largura, a prioridade é:

1. **Valores em reais e datas** nunca truncam nem quebram no meio, e o sinal fica junto do número. Quem cede é a descrição.
2. **Título da tela** nunca trunca: os botões do `ScreenHeader` descem para a linha de baixo quando não cabem; o botão principal pode virar só ícone, mantendo o rótulo para leitor de tela (Contas).
3. **Descrições** usam até duas linhas antes das reticências (`ListRow`). O texto truncado precisa de um lugar onde se leia inteiro; sem toque ou detalhe, a linha quebra sem limite (`ListRow wrap`). A descrição do item em revisão na Inbox aparece inteira.
4. Se o texto ficaria estreito demais ao lado do valor, o valor desce inteiro para a linha de baixo (`ListRow`); blocos de `Stat` em `flex flex-wrap` fazem o mesmo.
5. O **chip de período ativo** está à vista ao abrir (`PeriodNav`, sem animação).
6. Sem rolagem lateral do documento.

## Hoje

Home opinativa; responde "quanto posso gastar" sem toques.

### Implementado (FC2-F3-04)

Estado desta subseção: implementado, sem verificação em navegador. Código em `src/app/(app)/hoje/`; todos os números vêm de `getAvailable`.

- **Hero:** Normal (livre, R$/dia, dias, limite, ritmo), Aperto (falta, renda, três vencimentos e "Ver todos") ou convite "Definir Flex" quando o orçamento é virtual e o Flex é zero.
- **Aura:** as três camadas ficam no shell; `data-aura-state` do hero escolhe a visível (`shell.css`).
- **Vence em breve:** carrossel com atrasados primeiro e próximos 14 dias (limitado ao horizonte da engine: fim do ciclo ou renda); fatura leva a `/cartoes`.
- **Caixa:** gráfico projetado com faixa do cheque especial e composição do fim do ciclo.
- Abaixo continua o painel de análise do mês (FC2-EX-01). `loading.tsx` e `error.tsx` cobrem carregamento e erro.

Ainda não entregue (itens da lista abaixo): ritual e sequência, contas, "Confirmar recebimento", gráfico de ritmo (só a barra), tooltip no gráfico de caixa, convite para criar a primeira conta e cache com selo de defasagem.

### Cartão de transporte (FC2-EX-37)

Estado: implementado; conferido em navegador no ambiente de testadores, sem aparelho real. Números de `getTransportOverview` (ver [`../domain/transporte.md`](../domain/transporte.md)); a tela não soma.

**Ordem dos blocos da Hoje no celular** (o DOM segue a ordem da tela):

- **Modo Normal:** 1. limites; 2. hero; 3. transporte; 4. vence em breve; 5. caixa projetado e caixa no fim do ciclo; 6. ritual; 7. análise do mês.
- **Modo Aperto:** 1. hero; 2. transporte; 3. limites; 4. vence em breve; 5. caixa; 6. ritual; 7. análise. O que vence antes do salário é o mais urgente.

Sem cartão de limites ou de transporte, os demais sobem. A partir de 1024px, limites, hero, transporte e vencimentos ficam na coluna da esquerda, na mesma ordem, e o caixa na da direita.

### Cartão de limites (FC2-EX-38)

Estado: implementado; conferido em navegador no ambiente de testadores no modo Normal, sem aparelho real. O Aperto só tem teste de componente. Números de `AvailableView.limits` (ver [`../domain/flex.md`](../domain/flex.md)); a tela não soma.

- Só aparece com pelo menos uma linha que seja limite e Flex definido. Não mostra valor por dia (esse fica no cartão de transporte).
- **Linha** (`src/components/limits/limit-list.tsx`, a mesma de Planejar): nome em até duas linhas, "restam R$ X", barra com o marcador do dia e "gasto de limite · situação". Situação nesta ordem: "Passou R$ X", "Limite atingido", "Atenção" (a partir de 80%), "acima do ritmo", "dentro do ritmo".
- **Sublimite:** recuado, sem barra, com o nome do pai para o leitor de tela. O número é o que cabe (`availableCents`); quando a mãe aperta, "limitado por {mãe}"; quando ela estourou, "{mãe} passou do limite".
- **Rodapé:** "Total livre no ciclo" e, quando houver, os avisos "Os limites somam R$ X a mais do que está livre." e "As linhas somam R$ X a mais que o Flex.", este com link para Planejar.

- **Cartão** (slot `transport` do `AvailablePanel`), estados nesta ordem: sem teto (gasto, divisão e "Definir teto"; some sem teto e sem gasto); acima do teto ("Passou R$ X do teto", sem valor por dia); sem regra de renda ("Restam R$ X do teto"); sem dia presencial até o fim do ciclo; normal (valor por dia presencial, dias que faltam e gasto de hoje, barra com o marcador do dia, divisão Trabalho, Pessoal e A marcar, média e dias que cabem). "Perto do teto" e "O teto acabou" vão em texto, não só na cor. Sem média, a linha dela some. Botão "Marcar N gastos" ou "Ver gastos".
- **Falhas:** o erro da engine Disponível não tira o cartão; o erro do transporte tira só o cartão e o log leva só o nome do erro. Sem nenhum lançamento, aparece quando há teto.
- **Sheet "Gastos de transporte"** (`snap="tall"`): premissa da conta por dia, "Aceitar N sugestões" (até 100 por vez), `Segmented` "A marcar" e "Todos", grupos por dia (o mais recente primeiro) com "dia presencial" e a sugestão em texto, dois `Chip` por item. Um toque salva e tocar no selecionado limpa; a sugestão não aparece como seleção. Resposta otimista, um envio por item de cada vez, toast com "Desfazer" no toque único e no lote.

### Alvo completo

1. **Hero com aura** (`Hero`, estado calmo, tenso ou quente).
   - Modo Normal: "Livre para gastar até o fim do ciclo", valor em `NumberTicker`, R$/dia, `ProgressTrack` do ritmo (marcador do dia), "limite: flex" ou "limite: caixa".
   - Modo Aperto: "Falta até o salário", valor, lista curta do que vence antes e gráfico de saldo projetado com faixa do cheque especial.
2. **Ritual de hoje**: anel de 2 passos (revisar inbox, registrar gastos) e sequência semanal.
3. **Vence em breve**: `CardCarousel`; atrasados primeiro (`--fc-pend`/`--fc-out`); renda com ação "Confirmar recebimento".
4. **Caixa no fim do ciclo**: saldo, entradas previstas, faturas, fixas/DAS/parcelas, em `GlassCard`.
5. **Contas**: `ListRow` com saldo real e uso do cheque especial.

Vazio: sem contas, o hero vira convite para criar a primeira conta. Erro: último valor em cache com selo de defasagem.

## Lançamentos e Inbox

Cabeçalho com `SegmentedControl` Todos | Inbox (badge com o contador) e busca.

- **Todos:** lista agrupada por dia (caption com data e total do dia), `ListRow` por lançamento, busca instantânea, filtros em sheet, edição inline, swipe para ações rápidas, Desfazer em toda mudança. Previstos aparecem em estilo atenuado com `StatusPill`.
- **Inbox:** pilha de `InboxCard` ocupando a área central; contador "N restantes"; botões Adiar e Confirmar abaixo da pilha (equivalentes ao swipe); "criar regra" abre sheet com preview retroativo (quantos lançamentos seriam afetados). Vazio: "Inbox zerada" com resumo do dia.

## Captura (sheet)

Aberta pelo FAB (ou `/`, ⌘K e bot). `Sheet` em detent médio que sobe com o teclado.

1. Campo único focado, com placeholder de exemplos ("uber 18 ontem").
2. Linha de `Chip`s editáveis: tipo, valor, categoria, conta, data, parcelas.
3. Para cartão: faixa informando a fatura de destino e se vence no ciclo atual (impacta o caixa) ou não (só o flex).
4. Presets de parcelas (à vista, 2, 3, 6, 10, 12×) e sugestões recentes em chips rolantes.
5. Rodapé fixo: "Salvar" (primário) e "Salvar e outro"; após salvar, `Toast` com Desfazer.

Erro de parser: o texto permanece, chips não reconhecidos ficam em `--fc-pend` pedindo ajuste; nunca perde o que foi digitado.

## Planejar

Foco: para onde vai a renda do ciclo.

1. **Renda do ciclo**: base mais adicional presencial (calculado pelo calendário) e DAS, com o acumulado contra o teto anual do MEI em `ProgressTrack`.
2. **Barra de alocação**: contas e assinaturas, parcelas de dívida, DAS, Flex e "para sair do vermelho / reserva", em segmentos coloridos pela semântica (`--fc-debt`, `--fc-info`, `--fc-in`).
3. **Dívidas e juros**: lista ordenada por taxa (rotativo, cheque especial, Pix no crédito e limite convertido, consignado) com custo mensal em R$, saldo devedor e data prevista de quitação.
4. **Flex por categoria**: `ProgressTrack` com marcador do dia por balde; limites separados.
5. **Metas**: Reserva, Prioridade, Desejo e Quitação, com progresso e prazo estimado.

## Cartões

Foco: a fatura e quando ela vence.

### Implementado (FC2-F3-06 e FC2-F3-08)

Estado desta seção: implementado (o `estado: planejado` do arquivo vale para as telas ainda não entregues). Sem verificação em navegador.

`src/app/(app)/cartoes/` (Server Component). Cartão e fatura vêm da URL (`?cartao=<id>&fatura=<AAAA-MM>`), sem estado no cliente; padrão: primeiro cartão ativo e fatura atual. Dados de `getCardOverview` (ver [`../domain/cartoes.md`](../domain/cartoes.md)); rótulos em `cartoes-ui.ts`.

- Faixa de cartões com scroll-snap em CSS (única rolagem horizontal).
- Fatura atual primeiro: "Fatura de DD/MM", status, valor, fechamento, vencimento e "vence em N dias" (atraso em `--fc-pend`). Os rótulos de fatura trazem o ano quando não é o corrente ("Fatura de 05/11/2025").
- Anteriores em aberto, logo depois: um único resumo em tom `pend` ("N faturas anteriores em aberto" e o total), com a lista recolhida em `<details>`, da mais recente à mais antiga, cada item com rótulo, valor em aberto e link para as compras. Com uma só fatura, o item aparece direto. Selecionar uma delas abre o `<details>` e marca o item com `aria-current`.
- Limite (disponível, usado, barra, excesso, dias configurados, link para Mais > Contas), próximas faturas com a parte de parcelas, parcelas por mês e compras parceladas.
- Compras da fatura selecionada com total; o histórico de todas as faturas anteriores fica recolhido em `<details>` depois delas.
- Ordem no celular: fatura atual, anteriores em aberto, limite, próximas, parcelas, compras. A partir de 1024px: fatura e compras à esquerda, o resto à direita.
- Estados: sem cartão, cartão não configurado, fatura sem lançamentos, fatura com crédito, carregando (skeleton), erro de leitura (`error.tsx`, com "Tentar de novo").

### Ações (FC2-F3-08)

Um único `Sheet` por tela (`_components/card-actions.tsx`); os formulários estão em `action-sheets.tsx` e o view-model em `actions-ui.ts`. Chamam as rotas de `/api/statements`, `/api/purchases` e `/api/transactions/[id]`; depois do sucesso, toast e `router.refresh()`.

- **Pagar fatura** (fatura atual, próxima a pagar do resumo de anteriores e fatura selecionada): total ou parcial, conta de origem (pré-selecionada a de maior saldo), data. Avisa o uso do cheque especial e bloqueia acima do limite.
- **Lançamento** (toque na linha): mover para outra fatura (toast com Desfazer), estornar total ou parcial (com fatura do crédito opcional).
- **Compra parcelada** (toque na linha da compra ou na parcela): antecipar parcelas com desconto opcional e excluir a compra.
- Pagar, estornar, antecipar e excluir pedem um segundo toque; o botão fica bloqueado durante o envio e o sheet não fecha no meio dele. O erro aparece em `Banner` dentro do sheet.

### Planejado

Visual por emissor (`CardCarousel` com gradiente, com contraste de 4,5:1) e custo estimado de juros no aviso de cheque especial.

## Mais

Acessada pelo ícone no cabeçalho das telas principais (a TabBar tem quatro destinos). Lista agrupada em `GlassCard`: Relatórios, Contas, Categorias, Regras, Importar, Integrações (Telegram, MCP), Conta e segurança, Privacidade (modo ocultar valores) e Sobre. Cada item é uma `ListRow` com ícone; Importar mostra o último lote e itens pendentes.

## Estados e comportamento transversal

| Situação | Padrão |
|---|---|
| Carregando | skeleton com `--fc-glass`, sem spinner de tela inteira |
| Vazio | ícone, uma frase, uma ação |
| Erro | mensagem clara, ação "Tentar de novo", dado em cache se houver |
| Offline | selo discreto; captura continua em fila local |
| Privacidade | valores mascarados por `AmountText` |
| Desktop | mesmo conteúdo em duas colunas a partir de 1024px; TabBar vira barra lateral; `/` e ⌘K abrem a captura |
