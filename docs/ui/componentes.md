---
estado: vigente (primitivos da F0-04 implementados; TabBar, Fab, CardCarousel, InboxCard, Hero, StatusPill, Sparkline e gráficos seguem planejados)
fonte: src/components/fc/
ultima-revisao: 2026-12-29
---

# Catálogo de componentes

Primitivos dark glass em `src/components/fc/`, exportados por `src/components/fc/index.ts` (`import { Button, GlassCard } from '@/components/fc'`). O código manda; este doc descreve o contrato implementado. Todos usam só tokens `--fc-*` ([`design-system.md`](design-system.md)); o teste `tests/guards/no-literal-colors.test.ts` falha em cor literal em `src/components/**` e `src/app/**`.

Convenções: um arquivo por componente (`glass-card.tsx`, `amount-text.tsx`, ...); utilitários puros testáveis em `src/components/fc/lib/`; `@keyframes` e regras que o Tailwind não expressa em `src/components/fc/fc.css` (importado por `globals.css`). Componentes são de servidor por padrão; têm `'use client'`: `AmountText`, `Segmented`, `Sheet`, `Toast`/`Toaster`, `Field`/`MoneyField`. Primitivos recebem props: nenhum faz fetch, Prisma ou Server Action.

Galeria de desenvolvimento: `/ui` (`src/app/(dev)/ui/`), todos os estados com valores fictícios; responde 404 em produção.

Estados comuns a todo componente interativo: padrão, pressed (escala 0.97 com `--fc-spring`), foco visível (`outline` `--fc-iris`), desabilitado (opacidade 50%, sem sombra), carregando. Alvo de toque mínimo `--fc-touch-min` (44px).

## GlassCard

Contêiner de vidro. Base de quase tudo.

- Props: `variant` (`card` | `strong` | `bar` | `sheet`, padrão `card`), `padding` (`none` | `sm` | `md` | `lg`, padrão `md`), `as` (`div` | `section` | `article` | `aside` | `header` | `footer` | `li`), `className` + props de `div`.
- Anatomia: fundo `--fc-glass`/`--fc-glass-strong`/`--fc-glass-bar`/`--fc-glass-sheet`, borda 1px `--fc-rim`, raio `--fc-radius-lg` (`--fc-radius-xl` na `bar`), blur `--fc-blur-card`/`bar`/`sheet`, sombra `--fc-shadow-card`. Sem `backdrop-filter` (`@supports not`), cai em fundo sólido `--fc-ink-raised`.
- Do: um blur por contêiner. Don't: aninhar GlassCard; usar em itens de lista longa (use `ListRow` dentro de um único card).

## Aura

Decoração da tela Hoje.

- Props: `state` (`calm` | `tense` | `hot`, padrão `calm`), `className`.
- Anatomia: contêiner `absolute inset-0` com 3 blobs de gradiente radial `--fc-{state}-1/2/3`, `--fc-aura-blur`, deriva lenta por `transform` (keyframes em `fc.css`). `aria-hidden`. Posicione dentro de um contêiner `relative overflow-hidden`.
- Reduced motion: estática. Do: dizer o estado também em texto. Don't: usar fora de Hoje.
- Em `/hoje` o shell monta as três camadas e o `data-aura-state` do hero escolhe a visível.

## AmountText

Único jeito de renderizar dinheiro.

- Props: `cents` (Int), `tone` (`auto` | `in` | `out` | `pend` | `debt` | `neutral`, padrão `auto`), `size` (`amount` | `hero`), `showSign`, `hidden` (privacidade), `animate`, `className`.
- Formato fixado: `-R$ 1.234,56` (sinal antes do símbolo, espaço não separável), via `formatCurrency` (`src/lib/format.ts`). `tabular-nums`, `--fc-font-num`.
- `tone="auto"`: positivo `--fc-in`, negativo `--fc-out`, zero `--fc-text-2`. `neutral` usa `--fc-text`.
- `hidden`: mostra `R$ ••••`; nenhum dígito no DOM. `animate`: conta até o valor em `--fc-dur-count` (rAF, só texto); instantâneo com reduced motion.
- Acessibilidade: texto visual `aria-hidden`, mais `sr-only` com "menos 1.234 reais e 56 centavos".
- `size="hero"`: nunca é cortado. O primitivo mede o texto em `em` (`lib/amount-fit.ts`) e o CSS ajusta a fonte à largura do contêiner (`clamp(--fc-hero-size-min, 100cqi / em, --fc-hero-size-max)`); abaixo do piso, quebra a linha. O número usa o respiro direito do `GlassCard` (`--fc-hero-bleed`, igual ao padding: 24px no `lg`, 16px no `md`) só quando isso o mantém em 54px; encolhido, fica dentro do padding. A caixa mantém a altura de 54px, então não há salto ao ocultar. Precisa de um pai com largura própria (bloco ou coluna flex), não de um item encolhido ao conteúdo.
- Utilitários puros (`lib/amount.ts`): `toneForCents`, `formatAmountParts`, `formatAmountText`, `describeAmount`, `clampProgress`.

## Button e IconButton

- `Button` props: `variant` (`primary` | `glass` | `ghost` | `danger`, padrão `primary`), `size` (`md` | `lg` | `icon`), `loading` (desabilita, mostra spinner, `aria-busy`), `asChild` (aplica o estilo ao único filho, ex.: `<a>`), props de `button`.
- `primary`: fundo `--fc-iris`, texto `--fc-text-on-accent`, sombra `--fc-glow-iris`.
- `IconButton` props: `label` (obrigatório, vira `aria-label`; omitir é erro de tipo), `icon`, `variant` (padrão `glass`). 44x44px.
- Don't: dois `primary` na mesma tela.

## Chip

Atributo editável do rascunho de captura (categoria, valor, conta, data, tipo, parcelas).

- Props: `selected`, `onPress` (sem ele o chip é informativo), `onRemove` (mostra `x`), `removeLabel`, `tone` (`neutral` | `in` | `out` | `pend` | `info` | `debt`), `leading`, props de `button`.
- Selecionado: `--fc-iris-soft` com borda `--fc-iris`. Visual de 36px; botões internos com no mínimo 44x44px (vazam 4px acima e abaixo da pílula).
- Do: mostrar o valor interpretado. Don't: truncar valor monetário.

## Segmented

2 a 4 opções (Todos | Inbox, 7d | 30d | Ciclo).

- Props: `options` (`{ value, label }[]`), `value`, `onChange`, `label` (aria), `className`.
- `role="tablist"`, abas com `aria-selected`, tabindex móvel; setas esquerda/direita (e Home/End) movem a seleção. Indicador desliza por `transform` com `--fc-spring`.
- Don't: mais de 4 opções.

## ListRow

Linha padrão de listas.

- Props: `leading`, `title`, `subtitle`, `tag`, `detail`, `trailing`, `wrap`, `onPress` (linha inteira vira botão), `divider` (padrão true; some na última linha), `className`.
- Título e subtítulo vão até duas linhas; `wrap` tira o limite (linha sem detalhe para abrir). Se o texto ficaria estreito demais, o `trailing` desce para a linha de baixo (FC2-EX-29).
- Altura mínima 56px, divisor `--fc-divider`, sem vidro (coloque várias linhas dentro de um único `GlassCard`).
- Don't: duas ações concorrentes no mesmo toque; valor sem `AmountText`.

## CategoryIcon

- Props: `icon` (nome lucide em kebab-case do conjunto curado `CATEGORY_ICONS`, ou alias legado; desconhecido cai em `tag`), `colorKey` (`cat-1`..`cat-10`; inválido cai em `cat-10`, via `resolveCategoryColorKey`), `size` (`sm` 32 | `md` 40 | `lg` 48).
- Conjunto curado: cobre todos os `icon` de `DEFAULT_CATEGORIES` (árvore padrão da F1-07) mais alguns extras de uso comum (`banknote`, `dumbbell`, `film`, `phone`, `piggy-bank`, `pizza`). A chave é sempre o nome lucide canônico (ex.: `house`, `gamepad-2`, `circle-question-mark`). Import nomeado por ícone em `category-icon.tsx`; nunca `import * as` do `lucide-react`. Lista completa visível na galeria `/ui` (seção "CategoryIcon: todos os ícones").
- Aliases legados (`CATEGORY_ICON_ALIASES`): `home` -> `house`, `gamepad` -> `gamepad-2`. Resolvidos por `resolveCategoryIcon(name)`; dados novos devem gravar o nome canônico.
- Para adicionar um ícone: importar o componente nomeado de `lucide-react`, incluir em `CATEGORY_ICONS` (ordem alfabética). O teste `category-icon.test.ts` falha se a árvore padrão usar um nome sem mapeamento.
- Raio `--fc-radius-sm`, fundo `color-mix` da cor a 18%, glifo na cor cheia. Logos de bancos vêm de `src/lib/brands/`.
- Don't: usar a cor da categoria para sinalizar bom ou ruim.

## ProgressRing e ProgressBar

- `ProgressRing` props: `value` (0..1), `size` (px), `strokeWidth`, `tone` (`iris` | `in` | `out` | `pend` | `info` | `debt`), `label`, `children` (centro). SVG; `role="progressbar"` com `aria-valuenow`.
- `ProgressBar` props: `value`, `markerAt` (0..1, "dia ideal"), `tone`, `label`. Preenchimento por `transform: scaleX`; marcador vertical em `--fc-text`.
- `value` fora de 0..1 é limitado (`clampProgress`). A escolha do tom (ex.: passar do marcador) é da tela; o primitivo não decide significado.

## Sheet

Painel modal inferior (captura, edição, filtros), sobre Base UI Dialog.

- Props: `open`, `onOpenChange`, `title`, `children`, `snap` (`auto` | `tall`), `className`, `dirty`, `footer`, `avoidKeyboard`.
- `footer`: ações fixas abaixo do corpo rolável (botão de fora do `form` usa `form={id}`). `avoidKeyboard`: com o teclado virtual aberto (`visualViewport`), o sheet ancora no fim da área visível e não passa da altura dela; com menos de 280 px visíveis (iPhone deitado), o `footer` passa a rolar com o conteúdo.
- Scrim `--fc-scrim` (`--fc-z-scrim`), corpo `--fc-glass-sheet` com `--fc-blur-sheet`, cantos `--fc-radius-sheet`, alça, `--fc-z-sheet`, `padding-bottom: calc(var(--fc-space-4) + env(safe-area-inset-bottom))`.
- Fecha com Esc, toque no scrim, botão ou arrasto para baixo (alça/cabeçalho, ou o corpo no topo da rolagem), com rubber band, velocidade e mola; ver [`motion.md`](motion.md). Prende o foco e o devolve ao elemento de origem.
- Requer `viewport-fit=cover` no `<meta viewport>` para o `env(safe-area-inset-*)` valer no iPhone (declarado em `src/app/layout.tsx` pela F0-05).
- Don't: empilhar sheets; formulários longos.

- Formulário alterado: arrasto, Esc, scrim e botão Fechar não fecham; aparece "Descartar alterações?" (Continuar editando / Descartar). "Alterado" é qualquer `input`, `textarea` ou `select` com valor diferente do que tinha ao aparecer no sheet, um filho com `data-dirty` ou a prop `dirty`. `type="search"` e `data-dirty-ignore` não contam. Fechar por `open={false}` (depois de salvar) não pergunta.
- Arrasto só pela alça e pelo cabeçalho; o corpo apenas rola. `aria-modal="true"`, foco preso e devolvido (Base UI).
- Rolagem do fundo: travada pelo Base UI Dialog enquanto o sheet é `modal` (padrão; não passar `modal={false}`), e o corpo usa `overscroll-contain`. `window.scrollBy` por script ainda move a página; gesto e roda não.
- Desfoque: o fallback sólido de `fc.css` só vale quando o motor não suporta `backdrop-filter`. Motor que declara suporte e não desenha (WebKit do Playwright no Windows) mostra o fundo translúcido sem desfoque; captura dele não serve para julgar legibilidade do vidro (FC2-EX-27).
- Checkbox e radio: envolva em `label` (a regra de `fc.css` garante 44px de área clicável). Controles dentro de `Field` têm altura mínima de 44px.

## Toast, useToast e Toaster

- `toast({ message, tone, action, duration })` (também `useToast().toast`); `tone`: `neutral` | `success` | `info` | `warning` | `error`; `action`: `{ label, onPress }` (tipicamente "Desfazer"); `duration` padrão 5000 ms (com `action`, mínimo de 10 s, `--fc-dur-toast-undo`), `null` mantém; `error` não some sozinho (tem botão Fechar). `dismissToast(id)`.
- `<Toaster />` montado uma vez no shell: pílula de vidro abaixo do notch (`env(safe-area-inset-top)`), `role="status"` (`alert` em erro), no máximo 2 empilhados, pausa o timer com ponteiro/foco. Store de módulo: sem Provider.
- Do: todo salvar, apagar, adiar e importar em lote oferece Desfazer.

## Skeleton, EmptyState e Banner

- `Skeleton`: `className` (dimensione por ela); shimmer por `transform`, estático em reduced motion.
- `EmptyState`: `icon`, `title`, `description`, `action`; bloco central em `GlassCard`.
- `Banner`: `tone` (`info` | `pend` | `out` | `in`), `title`, `children`, `icon`; `role="note"` (`alert` em `out`). A cor não é o único sinal: o título é texto.

## Field e MoneyField

- `Field`: `label`, `error`, `hint`, `children` (nó, ou função que recebe `{ id, 'aria-describedby', 'aria-invalid' }`), `htmlFor`. Erro tem `role="alert"`.
- `MoneyField`: `label`, `error`, `hint`, `valueCents`, `onChangeCents`, `name`, `placeholder`, `disabled`, `required`, `autoFocus`. Campo de texto em pt-BR (`1.234,56`, `inputMode="decimal"`), fonte >= 16px, prefixo "R$", altura >= 44px. Estado local em texto (não sobrescreve a digitação; formata ao sair e, ao focar, tira o ponto de milhar: `1250,00`, mantendo a seleção do foco por Tab); não aceita negativo (o tipo do lançamento define o sinal); alteração com outro caractere é ignorada e não sobe ao pai; usa `parseBrlToCents` (com vírgula, o ponto é milhar; sem vírgula, um único ponto com até 2 casas é decimal). Nada é arredondado: mais de 2 casas ou milhar malformado é ilegível. Texto ilegível mostra "Valor inválido" no campo, entrega 0 centavos e `illegible = true` no segundo argumento de `onChangeCents`; campo vazio não é erro. Todo envio de formulário com `MoneyField` começa por `blockIllegibleMoney(raiz)`, que foca o campo e barra o envio.

## Shell de navegação

`TabBar`, o FAB `+`, `ScreenHeader`, `AppShell` e o sheet de captura (stub) vivem em `src/components/shell/` (específicos do shell, não primitivos de `fc/`); ver [`navegacao-e-pwa.md`](navegacao-e-pwa.md).

## Planejados (fora da F0-04)

Hero (F3-04), StatusPill/Pill, CardCarousel, InboxCard com swipe (F6-01), Sparkline e gráficos (F3-04/F6). Contratos de intenção: `docs/ui/padroes-de-tela.md` e as tasks correspondentes.

## Regra anti-cor-literal

`tests/guards/no-literal-colors.test.ts` (detector puro em `tests/guards/literal-colors.ts`) varre `src/components/**` e `src/app/**` (ts, tsx, css) e falha, com `arquivo:linha`, em:

- hex, `rgb(`/`hsl(`/`oklch(`/`lab(`/`color(display-p3 ...)`, classes de paleta do Tailwind (`bg-slate-500`);
- cores nomeadas do CSS (`red`, `white`, `darkslategray`...) em declaração (`color: red`, `border: 1px solid white`, `box-shadow: 0 0 4px black`, `boxShadow` inline), em valor arbitrário (`bg-[red]`, `shadow-[0_0_4px_black]`, `[color:red]`), dentro de `color-mix()` e em atributos SVG/ícone (`fill="white"`, `stroke="red"`, `color="red"`);
- `white`/`black`/`transparent` como utilitário (`bg-white`, `border-transparent`) e `transparent` em string de estilo JS (`background: 'transparent'`);
- alfa zero em token (`bg-fc-void/0`) fora da borda invisível;
- durações literais: `duration-150`, `delay-75`, `duration-[250ms]`, `transition: opacity 200ms`, `animation-duration: 2s` (use `duration-(--fc-dur-fast|base|slow)` ou `var(--fc-dur-*)`; `0s` é aceito).

Decisões:

- **`transparent` em CSS puro é permitido** (paradas de gradiente, `border-right-color`, `-webkit-tap-highlight-color`, final de `color-mix()`): não é um valor de cor. Como utilitário Tailwind ou string JS continua proibido.
- **Borda invisível**: para reservar 1px de layout (ex.: `focus-visible:border-ring` sem deslocar o conteúdo) use `border-fc-void/0` (ou `border-t-`/`border-l-`...). É a única forma de alfa zero aceita; qualquer outro `/0` em token é acusado. Pendência: token `--fc-clear` (ou equivalente) em `tokens.css` para substituir o idioma.
- **Comentários e outras chaves na mesma linha não contam**: nas regras por região (cor nomeada em declaração, `color-mix()`, transição/animação) o guard ignora comentários `//` e `/* */` e avalia só o valor da própria chave: se o valor começa com aspas, o literal (e os concatenados com `+`); senão, até a próxima chave da linha. Assim `color: 'var(--fc-out)', // vermelho (red)` e `{ color: 'var(--fc-cat-1)', name: 'Coral' }` passam, e `color: 'red', // nota` continua acusado. Acesso a propriedade com nome de cor (`user.green`, `green.main`) não é cor. Hex e classes de paleta seguem acusados até em comentário (são buscados na linha inteira).
- Um mesmo trecho é reportado uma vez só, mesmo quando duas regras o encontram.
- **Âncoras não são hex**: `href="#abc"`, `to="#fee"`, `url(#grad)` e entidades (`&#add;`) são ignorados. `#abc` em qualquer outro lugar (`color: '#abc'`) segue sendo hex.
- **Onde hex de cor pode existir**: o teste "hex de cor só existe onde a allowlist permite" varre `src/**` e `public/**` e só aceita hex em `src/styles/tokens.css`, `src/lib/brands/**` (cor de marca), `src/app/manifest.ts`, `src/app/icon*`, `src/app/apple-icon*`, `public/brands/**` e `public/icons/**`. Cada entrada de `ALLOWED_PATHS` carrega o motivo.
- Exceção pontual: comentário `fc-allow-literal-color: motivo` na mesma linha (motivo obrigatório; máximo de 10 no repositório).

## Checklist para novo primitivo

1. Existe equivalente no catálogo? Reutilize ou estenda.
2. Só tokens `--fc-*`; sem valores literais (o guard roda no `npm test`).
3. Estados: padrão, pressed, foco, desabilitado, carregando, vazio, erro.
4. Alvo de toque de 44px e rótulo acessível.
5. Respeita reduced motion (`@keyframes` precisam de regra própria em `fc.css`).
6. Entra na galeria `/ui`, neste catálogo e em `index.ts`; teste quando houver lógica pura.
