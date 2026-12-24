/** Escala do gráfico de caixa: só geometria, nenhum cálculo financeiro. */
export function chartScale(balances: readonly number[], floorCents: number, height: number) {
  // Zero e piso sempre entram no domínio, para a faixa do limite ficar visível.
  const max = Math.max(0, ...balances)
  const min = Math.min(0, floorCents, ...balances)
  const span = max - min || 1
  return {
    x: (index: number, width: number) =>
      balances.length > 1 ? (index / (balances.length - 1)) * width : width / 2,
    y: (cents: number) => ((max - cents) / span) * height,
  }
}
