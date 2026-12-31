import type { AccountType } from '@/server/modules/accounts'
import {
  abatementCategory,
  isDeclaredRefund,
  refundParts,
  splitRefund,
} from '@/server/modules/reports/domain/refund'
import type { FlexInputTx } from './types'

/** Lançamento como lido do ledger: valor ASSINADO (saída < 0). */
export interface BudgetLedgerRow {
  id: string
  /** `YYYY-MM-DD`. */
  date: string
  amount: number
  categoryId: string | null
  kind: FlexInputTx['kind']
  status: NonNullable<FlexInputTx['status']>
  excludeFromBudget: boolean
  /** Lançamento original quando este é um estorno (`refundOfId`). */
  refundOf: {
    kind: FlexInputTx['kind']
    excludeFromBudget: boolean
    categoryId?: string | null
    amount?: number
    /** Gasto original e as tags dele (finalidade do transporte); o Flex não os lê. */
    id?: string
    tags?: readonly string[]
  } | null
  /** Partes do reembolso dividido; `seriesId` é do gasto (ocorrência fixa não abate o flex). */
  allocations?: ReadonlyArray<{
    expenseId: string
    amountCents: number
    expense: {
      kind: FlexInputTx['kind']
      excludeFromBudget: boolean
      categoryId?: string | null
      seriesId?: string | null
      tags?: readonly string[]
    }
  }>
  /** Tags, descrição e tipo da conta identificam o estorno importado, que não tem `refundOfId`. */
  tags?: readonly string[]
  description?: string
  accountType?: AccountType
}

/** Marcador do gasto ligado: esta leitura não precisa do id dele. */
const DIRECT = 'direto'

/**
 * Converte para o contrato da engine (positivo = gasto). Devolução (regra única,
 * `isDeclaredRefund`) vira `EXPENSE` negativa: ligada, herda a categoria e a exclusão do gasto;
 * ligada a tarifa ou juros, que o flex não conta, não abate. `INCOME` no cartão sem vínculo e sem
 * tags, demais entradas e ajustes mantêm o tipo e a engine os ignora. `linkedLine`: o lançamento
 * tem vínculo, mesmo que esta linha seja a sobra.
 */
export function toFlexTx(row: BudgetLedgerRow, linkedLine = Boolean(row.refundOf)): FlexInputTx {
  const refund =
    isDeclaredRefund({
      kind: row.kind,
      amount: row.amount,
      description: row.description ?? '',
      tags: row.tags,
      refundOfId: linkedLine ? DIRECT : null,
      account: { type: row.accountType ?? 'CHECKING' },
    }) && (row.refundOf?.kind ?? 'EXPENSE') === 'EXPENSE'
  return {
    id: row.id,
    date: row.date,
    amountCents: -row.amount,
    categoryId: abatementCategory(
      refund && row.refundOf !== null,
      row.refundOf?.categoryId,
      row.categoryId,
    ),
    kind: refund ? 'EXPENSE' : row.kind,
    status: row.status,
    excludeFromBudget:
      row.excludeFromBudget || (refund && row.refundOf?.excludeFromBudget === true),
  }
}

/**
 * As linhas do flex de um lançamento: uma só ou, no reembolso dividido, uma por parte (na
 * categoria e exclusão do gasto dela) mais a sobra, tratada como reembolso sem vínculo.
 */
export function toFlexTxs({ allocations, ...row }: BudgetLedgerRow): FlexInputTx[] {
  const parts = refundParts(
    { amount: row.amount, refundOfId: row.refundOf ? DIRECT : null, allocations },
    row.refundOf?.amount,
  )
  return splitRefund(row.amount, parts).map((piece) => {
    const part = allocations?.find((item) => item.expenseId === piece.expenseId)
    const tx = toFlexTx(
      {
        ...row,
        id: part ? `${row.id}:${part.expenseId}` : row.id,
        amount: piece.amountCents,
        refundOf: piece.expenseId === DIRECT ? row.refundOf : (part?.expense ?? null),
      },
      parts.length > 0,
    )
    return part?.expense.seriesId ? { ...tx, excludeFromBudget: true } : tx
  })
}
