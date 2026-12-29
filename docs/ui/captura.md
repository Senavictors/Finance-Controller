---
estado: real
fonte: src/components/capture/, src/components/category-picker/ (tasks FC2-F2-04, FC2-EX-31)
ultima-revisao: FC2-EX-31 2026-12-29
---

# Sheet de captura

Abre de qualquer tela do app: `+` da tab bar, `/` (fora de campos e com a sheet fechada) ou Cmd/Ctrl+K. Fecha com Esc, toque no scrim, arrasto ou "Fechar". O campo de texto recebe o foco na abertura.

## Uma linha, um lançamento
`mercado 45,90 nubank ontem` é interpretado a cada tecla, sem rede (`parseQuickAdd` e `enrichDraft`; regras em [`../domain/captura.md`](../domain/captura.md) e [`../domain/merchants.md`](../domain/merchants.md)). Contexto e memória de estabelecimentos são carregados ao abrir, ficam em memória e são revalidados a cada abertura.

Cada campo vale nesta ordem: travado pelo dono, escrito no texto, sugerido (categoria e conta, com o motivo abaixo dos chips), última conta usada. Se o texto cita um apelido ambíguo, a conta fica em "Conta?".

## Chips
Tipo, Valor, Categoria (fora de transferência), Conta, Para (transferência), Data, Parcelas (despesa em cartão) e as tags. Tocar abre um seletor dentro da própria sheet; a escolha trava o campo (chip selecionado, "x" destrava). Parcelas se escolhem nos presets.

Salvar fica desabilitado sem valor, conta, destino (transferência) ou descrição, com cartão não configurado e com parcelas fora de cartão. Transferência sem palavra de descrição (`transf 500 pj para itau`) é gravada como "Transferência".

## Seletor de categoria
`CategoryPicker` (`src/components/category-picker/`), o mesmo da Inbox. Campo de busca no topo, por nome, sem acento e sem diferenciar maiúsculas; o nome do pai vale para os filhos e o pai aparece quando um filho casa. Sem busca, a ordem é: Sugestões, Recentes (até 4, tiradas dos estabelecimentos recentes já carregados), "Sem categoria" e a árvore completa. Durante esse seletor a sheet fica alta (`snap="tall"`), para o campo não descer conforme a lista encurta.

## Rodapé
**Salvar** e **Salvar e outro** ficam fixos abaixo do conteúdo rolável e acima da área segura. Com o teclado virtual aberto a sheet sobe e cabe na área visível (`visualViewport`); com menos de 280 px visíveis (iPhone deitado), os botões rolam com o conteúdo para não cobrir o campo. Falha ao salvar rola o aviso para a vista.

## Cartão
Presets À vista, 2×, 3×, 6×, 10× e 12× reescrevem o texto. O bloco da fatura (valor da parcela, vencimento e se pesa no caixa do ciclo) vem de `POST /api/capture/preview`; a tela não calcula fatura.

## Salvar
- **Salvar** (ou Enter): grava, fecha, atualiza a tela e mostra "Salvo · ..." com **Desfazer** por 10 s (mínimo dos toasts com ação).
- **Salvar e outro**: mantém conta e data travadas e a sheet aberta.
- Falha: a sheet fica com o rascunho e a mensagem da API. Repetir o mesmo rascunho reutiliza o `clientRequestId` (não duplica); mudar o rascunho gera outro.

## Rascunho
Fechar com texto guarda `{ text, savedAt }` em `sessionStorage` por 5 minutos. Os campos travados sobrevivem a fechar e reabrir, mas não a recarregar a página.

## Limitações
- Rodapé acima do teclado conferido só com `visualViewport` simulado; falta o iPhone.
- Abertura do teclado no iPhone ainda não conferida no aparelho: o foco é programático, na montagem do campo, e não há campo sempre montado fora da tela.
- Tempo de abertura e do gesto completo não foram medidos.
- A lista não é atualizada de forma otimista (`router.refresh()`).
- Não cria conta nem categoria.

## Proteções contra gravar errado

- A conta, o valor e a data que vão no envio são sempre os dos chips. Quando uma trava vence o que o texto diz (conta, data ou valor), a sheet avisa.
- Cartão só é sugerido para despesa. Para entrada, estorno e transferência, a sugestão por estabelecimento e a "última conta usada" ignoram cartões; cartão citado no texto é respeitado e a API responde com a recusa.
- Valor acima do teto da API bloqueia o Salvar.
- "Hoje" vem do relógio do aparelho no fuso de negócio a cada interpretação, não do contexto em cache: o app aberto de um dia para o outro não grava a véspera.
- Transferência sem descrição no texto é salva como "Transferência".
