/**
 * Regras puras do sheet de edição de um lançamento: o que pode ser editado, quais avisos
 * mostrar e o corpo do `PATCH` (só o que mudou). Nada aqui calcula dinheiro: o sinal do valor
 * e o saldo são do ledger, que também é quem barra de verdade o que não pode.
 */
import type { TransactionDto } from '@/server/modules/ledger/http/dto'
import { isDeclaredRefund } from '@/server/modules/reports/domain/refund'

export type TxnDetail = Pick<
  TransactionDto,
  | 'id'
  | 'kind'
  | 'status'
  | 'amount'
  | 'date'
  | 'description'
  | 'categoryId'
  | 'tags'
  | 'transferId'
  | 'statementId'
  | 'refundOfId'
>

export type EditableField = 'description' | 'amount' | 'category' | 'date' | 'status'

export interface EditRules {
  editable: Record<EditableField, boolean>
  /** Transferências não têm categoria: o campo nem aparece. */
  showCategory: boolean
  canDelete: boolean
  notices: string[]
}

export const NOTICE_TRANSFER = 'Transferência: a alteração vale para as duas contas.'
export const NOTICE_CARD = 'Compra no cartão: altere valor, data ou exclua pela aba Cartões.'
export const NOTICE_RECONCILED = 'Lançamento conciliado.'

const NONE: Record<EditableField, boolean> = {
  description: false,
  amount: false,
  category: false,
  date: false,
  status: false,
}

const only = (...fields: EditableField[]): Record<EditableField, boolean> => ({
  ...NONE,
  ...Object.fromEntries(fields.map((field) => [field, true])),
})

function baseFields(txn: TxnDetail, isTransfer: boolean): Record<EditableField, boolean> {
  if (isTransfer) return only('description', 'amount', 'date')
  switch (txn.kind) {
    case 'EXPENSE':
    case 'INCOME':
      return only('description', 'amount', 'category', 'date', 'status')
    case 'FEE':
    case 'INTEREST':
      return only('description', 'amount', 'category', 'date')
    default:
      return only('description', 'category', 'date')
  }
}

export function editRules(txn: TxnDetail): EditRules {
  const isTransfer =
    txn.transferId !== null || txn.kind === 'TRANSFER' || txn.kind === 'CARD_PAYMENT'
  const onStatement = txn.statementId !== null
  const reconciled = txn.status === 'RECONCILED'

  let editable = baseFields(txn, isTransfer)
  // Mexer em valor, data ou situação de uma compra de fatura dessincroniza a fatura.
  if (onStatement) {
    editable = {
      ...NONE,
      description: editable.description,
      category: editable.category,
    }
  }
  // O ledger só permite rótulos em conciliado.
  if (reconciled) editable = { ...NONE, category: editable.category }

  const notices: string[] = []
  if (reconciled) notices.push(NOTICE_RECONCILED)
  if (isTransfer && !reconciled) notices.push(NOTICE_TRANSFER)
  if (onStatement) notices.push(NOTICE_CARD)

  return {
    editable,
    showCategory: !isTransfer,
    canDelete: !onStatement && !reconciled,
    notices,
  }
}

export interface TxnForm {
  description: string
  /** Centavos em módulo. */
  amountCents: number
  categoryId: string | null
  date: string
  status: TxnDetail['status']
}

export function formFromDetail(txn: TxnDetail): TxnForm {
  return {
    description: txn.description,
    amountCents: Math.abs(txn.amount),
    categoryId: txn.categoryId,
    date: txn.date,
    status: txn.status,
  }
}

export interface TxnPatchBody {
  description?: string
  amount?: number
  categoryId?: string | null
  date?: string
  status?: TxnDetail['status']
}

export type TxnFormErrors = Partial<Record<'description' | 'amount' | 'date', string>>

export type PatchResult =
  /** `body: null`: nada mudou. */
  { ok: true; body: TxnPatchBody | null } | { ok: false; errors: TxnFormErrors }

export function buildPatch(txn: TxnDetail, form: TxnForm): PatchResult {
  const { editable } = editRules(txn)
  const body: TxnPatchBody = {}
  const errors: TxnFormErrors = {}

  if (editable.description) {
    const description = form.description.trim()
    if (!description) errors.description = 'Informe a descrição.'
    else if (description !== txn.description.trim()) body.description = description
  }
  if (editable.amount) {
    if (form.amountCents <= 0) errors.amount = 'Informe um valor maior que zero.'
    else if (form.amountCents !== Math.abs(txn.amount)) body.amount = form.amountCents
  }
  if (editable.category && form.categoryId !== txn.categoryId) body.categoryId = form.categoryId
  if (editable.date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) errors.date = 'Informe a data.'
    else if (form.date !== txn.date) body.date = form.date
  }
  if (editable.status && form.status !== txn.status) body.status = form.status

  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return { ok: true, body: Object.keys(body).length > 0 ? body : null }
}

export interface CategoryChoice {
  id: string
  name: string
  type: 'INCOME' | 'EXPENSE'
  children: CategoryChoice[]
}

export interface CategoryOption {
  id: string
  label: string
}

/**
 * Categorias compatíveis com o sentido do lançamento (saída: despesa; entrada: receita).
 * Estorno é entrada que abate um gasto, então usa as de despesa. A categoria atual nunca some
 * da lista (arquivada ou de outro tipo), para o campo não trocar de valor sozinho.
 */
export function categoryOptions(tree: readonly CategoryChoice[], txn: TxnDetail): CategoryOption[] {
  // Regra única de devolução; a conta não muda o sentido aqui.
  const isRefund = isDeclaredRefund({ ...txn, account: { type: 'CHECKING' } })
  const type = isRefund || txn.amount < 0 ? 'EXPENSE' : 'INCOME'
  const all = tree.flatMap((root) => [
    { id: root.id, label: root.name, type: root.type },
    ...root.children.map((child) => ({
      id: child.id,
      label: `${root.name} › ${child.name}`,
      type: child.type,
    })),
  ])
  const options = all.filter((item) => item.type === type).map(({ id, label }) => ({ id, label }))
  const current = txn.categoryId
  if (current !== null && !options.some((option) => option.id === current)) {
    const known = all.find((item) => item.id === current)
    options.unshift({ id: current, label: known?.label ?? 'Categoria atual' })
  }
  return options
}
