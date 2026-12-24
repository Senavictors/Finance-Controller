/**
 * Tags reservadas: identificam lançamentos criados pelo sistema. Edição comum, captura,
 * importação e regras não as põem nem tiram (FC2-EX-12).
 */

/** Dívida que o cartão já tinha quando foi cadastrado ("Saldo anterior"). */
export const OPENING_DEBT_TAG = 'saldo-inicial'

export function isReservedTag(tag: string): boolean {
  return tag.trim().toLowerCase() === OPENING_DEBT_TAG
}
