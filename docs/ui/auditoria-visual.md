---
estado: vigente
fonte: auditoria em Chrome headless sobre build de produção local (commit 2e8217b); FC2-F6-04; reverificação no commit b579d1c
ultima-revisao: 2026-12-24
---

# Auditoria visual (F6)

Veredito: **VETADO** para concluir a FC2-F6-04 (critérios pendentes; ver a task).

Método: 430x932 (DSF 3, toque) e 1440x900, página inteira, mais medições em 390x844. As capturas ficam fora do repositório. Este documento descreve só layout e comportamento.

## O que passou

- Sem rolagem horizontal da página em 390, 430 e 1440 nas 10 rotas.
- Nenhum erro ou aviso de console, erro de página, de hidratação ou resposta HTTP 4xx/5xx durante a navegação.
- Modo privacidade: nenhum valor com `R$` seguido de dígito no texto, em `aria-label`, `title`, `data-*` ou SVG, nas 10 rotas e nos sheets de captura, pagamento e flex.
- Movimento reduzido: nenhuma animação longa em execução na Hoje.
- Sheets fecham com Esc e devolvem o foco ao botão de origem (verificado no de captura).
- Estados vazios de Inbox, Planejar e Relatórios têm texto e, quando cabe, ação.

## Problemas

| Prioridade | Tela e tamanho | O que se vê | Onde (provável) | Correção |
|---|---|---|---|---|
| Alta | Sheets com formulário, mobile | Arrastar o cabeçalho para baixo fecha o sheet preenchido e o texto digitado se perde (reproduzido em Nova recorrência) | `components/fc/sheet.tsx`, `motion/use-sheet-drag.ts` | Com formulário alterado, recusar o fechamento por arrasto/scrim ou pedir confirmação |
| Alta | Todas, mobile e desktop | Texto terciário, inclusive rótulos inativos da tab bar, com contraste 3,5:1 (mínimo 4,5:1) | `styles/tokens.css` (`--fc-text-3`) | Subir o alfa e criar o teste de contraste |
| Média | Cartões | Limite "usado" aparece zerado apesar de haver faturas em aberto (confirmar a regra) | `cards-view.tsx` e use-case de limite | Calcular o usado pelas faturas em aberto, ou explicar a base do número |
| Média | Relatórios | Seção de juros diz não haver juros no período, mas a lista de lançamentos tem encargos (confirmar a regra) | `mais/relatorios` | Revisar o critério de seleção dos encargos |
| Média | Privacidade, Hoje e Lançamentos | Valores escritos sem `R$` dentro de descrições continuam legíveis | `fc/privacy/mask.ts` | Mascarar também o padrão decimal `0,00` nas descrições |
| Média | Sheet de pagamento, mobile | Abre com conta de origem sem saldo e já mostra erro bloqueante, citando cheque especial | sheet de pagamento de fatura | Pré-selecionar conta com saldo e ajustar o texto quando não há cheque especial |
| Média | Planejar, sem flex definido | Todas as barras de categoria ficam vazias e parecem quebradas | `planejar/budget-section.tsx` | Ocultar as barras ou usar proporção do total |
| Média | Análise, Relatórios, Hoje | A mesma categoria muda de cor entre telas | `mais/relatorios/_components/sections.tsx` | Usar a cor da categoria, não a da posição |
| Média | Análise, mobile e desktop | Chips de período com 36 px de altura | `mais/analise/page.tsx` | Altura mínima `--fc-touch-min` |
| Baixa | Lançamentos, mobile | Um botão com 30x44 px | lista de lançamentos | Largura mínima de 44 px |
| Baixa | Sheet de recorrência | Controles de 36 a 37 px de largura e caixa de seleção de 20 px | `planejar/recurring-sheet.tsx` | Ampliar a área de toque |
| Baixa | Hoje, mobile | Link no texto do hero com 17 px de altura (isento por ser link em frase) | hero | Nenhuma obrigatória |
| Baixa | Hoje | Gráfico de caixa sem linha de referência identificada; ponto inicial cortado na borda | `hoje/_components/cash-chart.tsx` | Margem horizontal e rótulo da linha de limite |
| Baixa | Hoje, "Vence em breve" | Título do cartão truncado | carrossel | Permitir duas linhas |
| Baixa | Contas, mobile | Ações das contas de cartão quebram em duas linhas, com vão grande | `mais/contas/account-card.tsx` | Agrupar em menu ou grade |
| Baixa | Relatórios, mobile | Chips de período quebram em duas linhas | página de relatórios | Rolagem horizontal ou segmentado |
| Baixa | Hoje, Planejar, Cartões, desktop | Grandes vazios em uma das colunas; tab bar de celular flutua sobre o conteúdo | layout das páginas e `shell.css` | Balancear colunas; navegação lateral no desktop |
| Baixa | Planejar, sheet | Botão diz "Definir flex", o título do sheet diz "Editar flex" | `planejar` | Unificar o texto |
| Baixa | Sheets | `role="dialog"` sem `aria-modal="true"` | `components/fc/sheet.tsx` | Adicionar o atributo |

## PWA

- Presentes: manifest (`standalone`, `portrait`, `pt-BR`, `theme_color` e `background_color`), ícones 192, 512 e maskable, `apple-touch-icon` 180, `mobile-web-app-capable` e `apple-mobile-web-app-capable`, status bar `black-translucent`, `viewport-fit=cover`, zoom liberado.
- Faltam: `apple-touch-startup-image`; cabeçalhos de segurança na resposta local; registro da decisão sobre não ter service worker na F6.

## Não verificado

Notch e safe areas em aparelho real, VoiceOver, instalação no iPhone, Lighthouse, zoom a 200%, contraste sobre a aura nos três estados, estados de erro e rolagem por toque dentro de sheet longo.

## Reverificação

Commit b579d1c, mesmo ambiente local (430x932 toque e 1440x900, medições em 390x844). Veto da FC2-F6-01: **retirado**. Conclusão da FC2-F6-04: segue **vetada**. Publicação: **não publicar** até o item 3 ser resolvido.

| Item | Situação | Observado |
|---|---|---|
| 1. Sheet com formulário preenchido | Resolvido para campos | Com texto ou número digitado, arrasto, Esc, scrim e X pedem confirmação; sem alteração fecham; arrasto pelo corpo não fecha; sem falso positivo em 10 sheets |
| 2. Contraste terciário e navegação | Resolvido | Terciário a partir de 4,94:1; rótulos da navegação a partir de 5,06:1 |
| 3. Limite usado do cartão | Não resolvido | Usado continua zerado com faturas em aberto, em Cartões e em Contas |
| 4. Juros nos relatórios | Resolvido | A seção lista os encargos do período por tipo e por mês |
| 5. Privacidade | Resolvido | Nenhum valor com ou sem prefixo de moeda no texto visível das 10 rotas; datas e parcelas preservadas |
| 6. Pagar fatura, Planejar sem flex, cores | Resolvido | Sheet abre sem erro; barras mostram a parte de cada categoria; cores iguais entre Hoje, Análise e Relatórios |
| 7. Alvos e rolagem horizontal | Em parte | Sem rolagem horizontal; nas rotas resta só o link em frase; em sheets há caixa de seleção de 20 px e um botão de 38x16 |
| 8. Desktop 1440 | Resolvido | Trilho lateral sem cobrir conteúdo; colunas aceitáveis |
| 9. Regressões | Resolvido | Nenhum erro de console, hidratação ou HTTP |

### O que falta

| Prioridade | Tela | Componente provável | Correção |
|---|---|---|---|
| Alta | Cartões e Contas | `cards/domain/card-usage.ts` e saldo exibido em Contas | Ajustes positivos sem fatura (origem importação) anulam as faturas em aberto; decidir a regra com o dono (quitaram a dívida ou não) e alinhar usado, faturas em aberto e projeção, com teste |
| Média | Sheets com chips ou segmentado (recorrência, meta, linha, conta, conferir saldo, pagamento) | `fc/sheet.tsx` e formulários | Alterar só um chip e fechar descarta sem confirmação; passar `dirty` ou `data-dirty` |
| Baixa | Captura | `capture-sheet.tsx` | "Descartar" mantém o rascunho, que reaparece; limpar o rascunho ou trocar o texto |
| Baixa | Sheets | recorrência e edição de conta | Ampliar a caixa de seleção e o botão pequeno |
| Baixa | Contas, mobile | `mais/contas/account-card.tsx` | Ações em grade deixam um botão sozinho e muito vão vertical |
| Baixa | Contas e Importar | iniciais do avatar | 4,48:1, mínimo 4,5:1 |

Não verificado nesta rodada: aparelho real, VoiceOver, instalação, Lighthouse, zoom a 200%, contraste sobre a aura, reordenar metas e seletor de categoria da Inbox.
