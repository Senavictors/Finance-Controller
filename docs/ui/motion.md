---
estado: implementado
fonte: src/styles/tokens.css, src/components/fc/motion/, src/components/fc/fc.css
ultima-revisao: 2026-12-24
---

# Motion (FC2-F6-01)

## Tokens

| Token | Valor | Uso |
|---|---|---|
| `--fc-spring-snappy` / `--fc-dur-spring-snappy` | `linear()` de mola 520/38, 420ms | abertura da sheet, indicadores |
| `--fc-spring-gentle` / `--fc-dur-spring-gentle` | `linear()` de mola 260/28, 560ms | saída da sheet, entrada de aba |
| `--fc-press-scale` | 0.97 | toque (`active:scale-(--fc-press-scale)`) |

Os easings são gerados por `node scripts/gen-spring-tokens.mjs` (bloco `spring:start`/`spring:end` de `tokens.css`; rode o Prettier depois). Sem suporte a `linear()`, caem em `--fc-spring`. Os números das molas ficam em `spring.ts` e no script: mude os dois juntos.

## Comportamentos

- **Abas**: `src/app/(app)/template.tsx` monta `TabTransition`: entrada por `opacity` + `translateX` de `--fc-space-3`, direção pela ordem Hoje, Lançamentos, Planejar, Cartões, Mais. Sem saída, sem animação na primeira carga nem entre sub-rotas da mesma aba.
- **Tab bar**: só o indicador ativo desliza.
- **Sheet**: arraste a alça/cabeçalho, ou o corpo quando tudo está no topo da rolagem (toques em `input`, `textarea`, `select` e `[data-no-drag]` não arrastam). Para cima há rubber band (até 120px). Fecha com velocidade >= 0,5 px/ms ou distância >= 30% da altura; flick para cima (<= -0,3 px/ms) mantém aberta. Volta com a mola `snappy` (`animateSpring`, com a velocidade do dedo); o fechamento é a transição CSS `gentle`, a partir de onde o dedo soltou. Botão, Esc e scrim continuam valendo.
- **Toque**: `Button`, `ListRow`, `Chip`, `Segmented`, abas e `+` encolhem com `--fc-press-scale`. Não há dependência de vibração nem de som.
- **Movimento reduzido**: durações viram 1ms e a escala vira 1; aura, aba e toast ficam parados; `animateSpring` aplica o valor final; o count-up mostra o total. A sheet continua arrastável. Em JS use `useReducedMotion()` ou `prefersReducedMotion()`.

## Regras de 120 Hz

1. Animar só `transform` e `opacity` (a propriedade `scale` conta como transform). Nunca tamanho, posição, sombra, `filter` ou `backdrop-filter`.
2. Blur só em elementos que não mudam de conteúdo durante o movimento.
3. Nenhum `setState` por quadro: escreva no DOM por ref.
4. `will-change` nunca permanente em listas.
5. O Modo de Pouca Energia do iOS limita a 60 Hz; a lógica é por tempo, não por quadro.

## Como medir

Com o iPhone ligado a um Mac: Safari > Desenvolvedor > Web Inspector > Timelines (Frames), e grave abrir/arrastar a sheet, trocar de aba e rolar a Hoje. Ainda não há medidor `?perf=1` no app.
