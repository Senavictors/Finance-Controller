/**
 * Limites separados do ciclo nas tools (FC2-EX-38; ADR-035): formata os limites em reais e
 * acrescenta `limitesDoCiclo` às escritas de gasto. Os números vêm do `getFlex`.
 */
import type { FlexView, LimitsResult, SpendingLimit } from '@/server/modules/budget'

import { reais } from './kit'
import type { ToolDefinition } from './registry'

/** Escritas que podem mudar o gasto de um limite. */
export const SPENDING_LIMIT_TOOLS: ReadonlySet<string> = new Set([
  'criar_lancamento',
  'lancar_por_texto',
  'criar_compra_no_cartao',
  'excluir_compra_no_cartao',
  'estornar_compra_no_cartao',
  'antecipar_parcelas',
  'importar_lancamentos',
  'importar_arquivo',
  'desfazer_importacao',
  'desfazer_lancamento_por_texto',
  'atualizar_lancamento',
  'excluir_lancamento',
  'revisar_lancamento',
  'revisar_em_lote',
  'confirmar_previsto',
  'casar_lancamento_com_previsto',
  'vincular_estorno',
  'desvincular_estorno',
  'aplicar_vinculos_de_estorno',
])

/** Sem `dryRun` no pedido, estas só simulam e o schema não traz o padrão. */
const DRY_RUN_WHEN_OMITTED: ReadonlySet<string> = new Set(['aplicar_vinculos_de_estorno'])

export const NO_LIMIT_CHANGED = 'O lançamento não conta nos limites deste ciclo.'

type CategoryName = (id: string | null) => string

/** `null` é gasto sem categoria; id que `find` não acha é categoria que a tool não carrega. */
export function categoryLabel(find: (id: string) => string | null | undefined): CategoryName {
  return (id) => (id === null ? 'Sem categoria' : (find(id) ?? 'Categoria arquivada'))
}

export function categoryNamer(categories: ReadonlyArray<{ id: string; name: string }>) {
  const names = new Map(categories.map((category) => [category.id, category.name]))
  return categoryLabel((id) => names.get(id))
}

function itemOut(item: SpendingLimit, items: readonly SpendingLimit[], nameOf: CategoryName) {
  return {
    nome: item.label,
    categoria: item.categoryId === null ? null : nameOf(item.categoryId),
    dentroDe: items.find((other) => other.key === item.parentKey)?.label ?? null,
    limite: reais(item.limitCents),
    gasto: reais(item.spentCents),
    restante: reais(item.remainingCents),
    cabe: reais(item.availableCents),
    percentual: item.pct,
    ritmo: item.pace,
    situacao: item.status,
  }
}

/** Bloco `limites` das leituras. */
export function limitsOut(limits: LimitsResult, nameOf: CategoryName) {
  return {
    itens: limits.items.map((item) => itemOut(item, limits.items, nameOf)),
    reservado: reais(limits.allocatedCents),
    acimaDoFlex: reais(limits.overAllocatedCents),
    oQueEntraEmLazerEOutros: limits.restCategories.map((item) => ({
      categoria: nameOf(item.categoryId),
      gasto: reais(item.spentCents),
    })),
  }
}

/** Só os limites em que o teto, o gasto ou o que ainda cabe mudou. */
function changedLimits(before: FlexView, after: FlexView) {
  const previous = new Map(before.limits.items.map((item) => [item.key, item]))
  const nameOf = categoryNamer(after.categories)
  const mudaram = after.limits.items.flatMap((item) => {
    const old = previous.get(item.key)
    const same =
      old &&
      old.limitCents === item.limitCents &&
      old.spentCents === item.spentCents &&
      old.availableCents === item.availableCents
    if (same) return []
    return [
      {
        ...itemOut(item, after.limits.items, nameOf),
        diferencaNoGasto: reais(item.spentCents - (old?.spentCents ?? 0)),
      },
    ]
  })
  return mudaram.length > 0 ? { mudaram } : { mudaram, motivo: NO_LIMIT_CHANGED }
}

/** Falha na leitura não pode virar erro de uma escrita já feita. Só o nome do erro vai ao log. */
async function safely<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read()
  } catch (error) {
    console.error(
      '[tools] falha ao ler os limites do ciclo:',
      error instanceof Error ? error.name : 'erro desconhecido',
    )
    return null
  }
}

/** Simulação não grava: os argumentos passam pelo schema para valer o padrão de `dryRun`. */
function isPreview(tool: ToolDefinition, args: unknown): boolean {
  const parsed = tool.schema.safeParse(args)
  // Argumento inválido: a própria tool recusa, sem leitura nenhuma.
  if (!parsed.success) return true
  const { dryRun } = parsed.data as { dryRun?: boolean }
  return dryRun ?? DRY_RUN_WHEN_OMITTED.has(tool.name)
}

export function withSpendingLimits(tool: ToolDefinition): ToolDefinition {
  if (!SPENDING_LIMIT_TOOLS.has(tool.name)) return tool

  return {
    ...tool,
    async run(deps, ctx, args) {
      const domains = deps.dominios
      // `in` não monta a dependência: a montagem fica dentro de `safely`.
      if (!domains || !('planejamento' in domains) || isPreview(tool, args)) {
        return tool.run(deps, ctx, args)
      }
      let today: string | undefined
      const read = () =>
        safely(async () => {
          const planning = domains.planejamento!
          today ??= planning.today()
          return planning.getFlex(ctx.userId, today)
        })

      const before = await read()
      const result = await tool.run(deps, ctx, args)
      if (typeof result !== 'object' || result === null) return result
      // importar_arquivo que só pede o mapeamento das colunas não gravou nada.
      if ('precisaDeMapeamento' in result && result.precisaDeMapeamento) return result
      const after = before && (await read())
      return {
        ...result,
        limitesDoCiclo: before && after ? changedLimits(before, after) : null,
      }
    },
  }
}
