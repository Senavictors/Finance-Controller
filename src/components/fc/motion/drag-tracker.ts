import { rubber } from './sheet-release'

/** Janela (ms) usada para estimar a velocidade ao soltar; dedo parado = velocidade zero. */
const VELOCITY_WINDOW_MS = 100

export function createDragTracker(startY: number, startTime: number) {
  let samples = [{ y: startY, t: startTime }]

  return {
    /** Deslocamento da sheet: 1:1 para baixo, rubber band para cima. */
    move(y: number, t: number): number {
      samples = [...samples.filter((sample) => t - sample.t <= VELOCITY_WINDOW_MS), { y, t }]
      const delta = y - startY
      return delta >= 0 ? delta : -rubber(-delta)
    },
    release(t: number): { distance: number; velocity: number } {
      const last = samples[samples.length - 1]!
      const first = samples.find((sample) => t - sample.t <= VELOCITY_WINDOW_MS) ?? last
      const elapsed = last.t - first.t
      return {
        distance: last.y - startY,
        velocity: elapsed > 0 ? (last.y - first.y) / elapsed : 0,
      }
    },
  }
}

type ScrollNode = { scrollTop: number; parentElement: ScrollNode | null }

/** O corpo só arrasta a sheet se nada entre o alvo e ele estiver rolado. */
export function isScrolledToTop(target: ScrollNode | null, body: ScrollNode): boolean {
  for (let node = target; node; node = node.parentElement) {
    if (node.scrollTop > 0) return false
    if (node === body) break
  }
  return true
}
