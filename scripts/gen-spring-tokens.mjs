// Gera os easings `--fc-spring-*` (CSS linear()) em src/styles/tokens.css a partir das molas de
// src/components/fc/motion/spring.ts. Uso: node scripts/gen-spring-tokens.mjs
import { readFileSync, writeFileSync } from 'node:fs'

const FILE = 'src/styles/tokens.css'
const SAMPLES = 48
const SUBSTEPS = 32
const SPRINGS = {
  snappy: { stiffness: 520, damping: 38, mass: 1, durationMs: 420 },
  gentle: { stiffness: 260, damping: 28, mass: 1, durationMs: 560 },
}

function linear({ stiffness, damping, mass, durationMs }) {
  const dt = durationMs / 1000 / SAMPLES / SUBSTEPS
  let value = 0
  let velocity = 0
  const points = [0]
  for (let i = 1; i <= SAMPLES; i++) {
    for (let s = 0; s < SUBSTEPS; s++) {
      velocity += ((-stiffness * (value - 1) - damping * velocity) / mass) * dt
      value += velocity * dt
    }
    points.push(i === SAMPLES ? 1 : Number(value.toFixed(4)))
  }
  return `linear(${points.join(', ')})`
}

const block = Object.entries(SPRINGS)
  .map(
    ([name, spring]) =>
      `  --fc-spring-${name}: ${linear(spring)};\n  --fc-dur-spring-${name}: ${spring.durationMs}ms;`,
  )
  .join('\n')

const css = readFileSync(FILE, 'utf8')
const marked = /(\/\* spring:start[^\n]*\n)[\s\S]*?( *\/\* spring:end \*\/)/
if (!marked.test(css)) throw new Error(`marcadores spring:start/end ausentes em ${FILE}`)
writeFileSync(
  FILE,
  css.replace(marked, (_, start, end) => `${start}${block}\n${end}`),
)
