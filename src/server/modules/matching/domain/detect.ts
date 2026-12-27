/**
 * Detecção de transferência entre contas próprias e de pagamento de fatura (FC2-F4-04). Puro:
 * só pontua e explica; quem converte é a aplicação, a pedido do dono. Centavos, datas `AAAA-MM-DD`.
 */

export const TRANSFER_DAY_WINDOW = 1
/** Pagamento aceito do fechamento da fatura até tantos dias depois do vencimento. */
export const PAYMENT_DAYS_AFTER_DUE = 45

export interface CashMovement {
  id: string
  accountId: string
  accountName: string
  date: string
  /** Assinado: negativo sai. */
  amount: number
  description: string
}

export interface OpenStatement {
  statementId: string
  cardName: string
  statementKey: string
  closingDate: string
  dueDate: string
  /** Em aberto, centavos (> 0). */
  open: number
}

export interface TransferSuggestion {
  outgoing: CashMovement
  incoming: CashMovement
  /** 0..1. */
  score: number
  /** `true` quando alguma ponta tem outro par possível. */
  ambiguous: boolean
  reasons: string[]
}

export interface PaymentSuggestion {
  payment: CashMovement
  statement: OpenStatement
  score: number
  ambiguous: boolean
  /** `false`: pagamento parcial. */
  total: boolean
  reasons: string[]
}

const DAY_MS = 86_400_000
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS)
const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
const round = (value: number) => Math.round(value * 100) / 100

const TRANSFER_HINT = /\b(TED|DOC|TRANSF\w*|PIX|MESMA TITULARIDADE|ENTRE CONTAS)\b/
const PAYMENT_HINT = /\b(FATURA|FAT|PAGAMENTO CARTAO|PGTO CARTAO|PAGTO CARTAO)\b/

/**
 * Um lançamento só, pela descrição: fala em transferência ou cita a outra conta. É o mesmo sinal
 * que pontua o par em `suggestTransfers`.
 */
export function indicatesTransfer(description: string, otherAccountName?: string): boolean {
  const text = plain(description)
  return TRANSFER_HINT.test(text) || (!!otherAccountName && text.includes(plain(otherAccountName)))
}

export function suggestTransfers(movements: readonly CashMovement[]): TransferSuggestion[] {
  const outs = movements.filter((m) => m.amount < 0)
  const ins = movements.filter((m) => m.amount > 0)
  const pairs = outs.flatMap((out) =>
    ins
      .filter(
        (into) =>
          into.accountId !== out.accountId &&
          into.amount === -out.amount &&
          Math.abs(dayDiff(out.date, into.date)) <= TRANSFER_DAY_WINDOW,
      )
      .map((into) => ({ outgoing: out, incoming: into })),
  )
  const uses = new Map<string, number>()
  for (const { outgoing, incoming } of pairs) {
    for (const id of [outgoing.id, incoming.id]) uses.set(id, (uses.get(id) ?? 0) + 1)
  }
  return pairs
    .map(({ outgoing, incoming }) => {
      const sameDay = outgoing.date === incoming.date
      const text = plain(`${outgoing.description} ${incoming.description}`)
      const named =
        plain(outgoing.description).includes(plain(incoming.accountName)) ||
        plain(incoming.description).includes(plain(outgoing.accountName))
      const hinted = named || TRANSFER_HINT.test(text)
      return {
        outgoing,
        incoming,
        score: round(0.6 + (sameDay ? 0.2 : 0.1) + (hinted ? 0.2 : 0)),
        ambiguous: uses.get(outgoing.id)! > 1 || uses.get(incoming.id)! > 1,
        reasons: [
          'Mesmo valor, sai de uma conta e entra em outra.',
          sameDay ? 'Mesmo dia.' : 'Um dia de diferença.',
          ...(hinted ? ['A descrição indica transferência.'] : []),
        ],
      }
    })
    .sort((a, b) => b.score - a.score || a.outgoing.date.localeCompare(b.outgoing.date))
}

/**
 * Total: valor igual ao aberto. Parcial: menor que o aberto e a descrição fala em fatura. Nunca
 * acima do aberto.
 */
export function suggestCardPayments(
  movements: readonly CashMovement[],
  statements: readonly OpenStatement[],
): PaymentSuggestion[] {
  const found = movements
    .filter((m) => m.amount < 0)
    .flatMap((payment) => {
      const value = -payment.amount
      const hinted = PAYMENT_HINT.test(plain(payment.description))
      return statements.flatMap((statement) => {
        const afterDue = dayDiff(statement.dueDate, payment.date)
        const total = value === statement.open
        if (dayDiff(statement.closingDate, payment.date) < 0) return []
        if (afterDue > PAYMENT_DAYS_AFTER_DUE || value > statement.open) return []
        if (!total && !hinted) return []
        const near = Math.abs(afterDue) <= 5
        return [
          {
            payment,
            statement,
            total,
            score: round((total ? 0.6 : 0.3) + (hinted ? 0.3 : 0) + (near ? 0.1 : 0)),
            reasons: [
              total ? 'Valor igual ao total em aberto.' : 'Valor é parte do total em aberto.',
              ...(hinted ? ['A descrição indica pagamento de fatura.'] : []),
              near ? 'Data próxima do vencimento.' : 'Pago depois do fechamento.',
            ],
          },
        ]
      })
    })
  return found
    .map((s) => ({
      ...s,
      ambiguous: found.some((o) => o !== s && o.payment.id === s.payment.id && o.score >= s.score),
    }))
    .sort((a, b) => b.score - a.score || a.payment.date.localeCompare(b.payment.date))
}
