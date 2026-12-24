/**
 * Peças comuns das tools (ADR-025, ADR-033). Cada domínio declara as suas tools em
 * `./domains/<dominio>.ts` contra uma interface de dependências própria; o registro
 * (`./registry`) junta tudo e a borda (`./service`) liga ao Prisma real.
 */
import { z } from 'zod'

import { IdempotencyPendingError, type RunOnce } from '@/server/modules/idempotency'

export interface ToolContext {
  userId: string
}

/** Erro de uso da tool, com mensagem segura para devolver ao agente. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolError'
  }
}

/** Tool de um domínio, tipada pelas dependências `D` desse domínio. */
export interface DomainTool<D> {
  name: string
  title: string
  description: string
  /** Tool de escrita: só é publicada com a escrita habilitada. */
  write: boolean
  destructive?: boolean
  schema: z.ZodType
  run(deps: D, ctx: ToolContext, args: unknown): Promise<unknown>
}

/** Declara uma tool validando `args` pelo schema antes de chamar `run`. */
export function defineTool<D, S extends z.ZodType>(tool: {
  name: string
  title: string
  description: string
  write: boolean
  destructive?: boolean
  schema: S
  run(deps: D, ctx: ToolContext, args: z.infer<S>): Promise<unknown>
}): DomainTool<D> {
  return { ...tool, run: (deps, ctx, args) => tool.run(deps, ctx, tool.schema.parse(args)) }
}

export const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T12:00:00.000Z`)
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  }, 'Data inexistente no calendário.')
  .describe('Data AAAA-MM-DD')

/** Centavos inteiros → reais com duas casas, para a saída das tools. */
export const reais = (cents: number) => Math.round(cents) / 100

/** Normaliza nomes para comparar sem diferenciar maiúsculas e espaços nas pontas. */
export const norm = (value: string) => value.trim().toLocaleLowerCase('pt-BR')

/** Data de calendário AAAA-MM-DD → `Date` ao meio-dia UTC (regra do projeto). */
export const toNoonUtc = (date: string) => new Date(`${date}T12:00:00.000Z`)

/** `Date` → AAAA-MM-DD. */
export const toDay = (date: Date) => date.toISOString().slice(0, 10)

/** `clientRequestId` das escritas que passam por `once`. */
export const operationKey = z
  .string()
  .min(8)
  .max(200)
  .optional()
  .describe('Identificador único desta operação; repetir a chamada com o mesmo valor não duplica.')

/** Frase comum das descrições das tools que aceitam `operationKey`. */
export const RETRY_HINT =
  'Envie sempre clientRequestId (um UUID novo por operação): em timeout ou erro de rede, repita com o mesmo valor, que nada é duplicado.'

// Datas vão marcadas para voltarem como `Date` na repetição.
function encode(value: unknown): string {
  return JSON.stringify({ value }, function (this: Record<string, unknown>, key, item) {
    const raw = this[key]
    return raw instanceof Date ? { $date: raw.toISOString() } : item
  })
}

function decode<T>(text: string): T {
  const parsed = JSON.parse(text, (_, item) =>
    item && typeof item.$date === 'string' ? new Date(item.$date) : item,
  ) as { value: T }
  return parsed.value
}

/**
 * Envolve a chamada de escrita de uma tool. Sem `key`, só executa. Com `key`, guarda o retorno do
 * use-case no `resultId` e o devolve na repetição; `tag` acrescenta `jaExistia`.
 */
export async function once<T>(
  runOnce: RunOnce,
  userId: string,
  scope: string,
  key: string | undefined,
  action: () => Promise<T>,
): Promise<{ value: T; tag: { jaExistia?: boolean } }> {
  if (key === undefined) return { value: await action(), tag: {} }
  let fresh: { value: T } | undefined
  try {
    const result = await runOnce(userId, scope, key, async () => {
      fresh = { value: await action() }
      return encode(fresh.value)
    })
    const value = fresh ? fresh.value : decode<T>(result.resultId)
    return { value, tag: { jaExistia: result.replayed } }
  } catch (error) {
    if (error instanceof IdempotencyPendingError) throw new ToolError(error.message)
    throw error
  }
}
