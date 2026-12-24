---
estado: real
fonte: src/app/(app)/mais/relatorios/ (task FC2-F6-03)
ultima-revisao: FC2-F6-03 2026-12-24
---

# Tela Mais > Relatórios

Server Component sem JavaScript próprio no cliente. O período vem da URL (`?p=`): `mes`, `anterior`, `3m`, `6m` (padrão), `12m`, sempre em meses de calendário.

| Bloco | Conteúdo |
|---|---|
| Fluxo de caixa | Resultado em destaque, Entrou e Saiu, barras por mês (`MonthBars`) e lista mês a mês com resultado e acumulado |
| Categorias | Total, variação contra o período anterior, 9 maiores, "Outros" e "Sem categoria" (`BarList`) |
| Obrigatório, necessário e desejo | Barra empilhada com valor e percentual (`StackedBar`) |
| Juros pagos | Total, variação, por origem e por mês |

- 430 px: blocos empilhados, sem rolagem horizontal. A partir de `lg`: fluxo em largura total (gráfico ao lado da lista) e as demais visões em duas colunas.
- Cada bloco tem estado vazio; sem nenhum dado, a tela mostra um único vazio.
- Cores só por token (`cat-*`), sempre com o nome escrito ao lado.

## Pendências

Modo privacidade (F6-02), skeleton de carregamento e tooltip por toque nas barras.
