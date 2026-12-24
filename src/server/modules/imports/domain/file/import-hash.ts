/**
 * Identificador estável de cada linha de um arquivo (RN-03 da FC2-F4-01). Junto com o `source`
 * da conta, forma o `importHash`. Domínio puro.
 */
import type { ParsedRow } from './types'

const MAX_HASH_DESCRIPTION = 40

/**
 * NÃO ALTERAR: mudar esta função quebra a deduplicação de tudo que já foi importado. Qualquer
 * alteração exige ADR e migração de hashes. Mantém dígitos ("LOJA 12" difere de "LOJA 21").
 */
export function normalizeForHash(description: string): string {
  return description
    .toUpperCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_HASH_DESCRIPTION)
}

/**
 * Um id por linha, na mesma ordem: `AAAA-MM-DD:centavos:DESCRICAO[:pNdeM]:ocorrencia`. A ocorrência conta
 * as linhas idênticas dentro do arquivo, então deve ser calculada sobre todas as linhas lidas.
 */
export function rowExternalIds(rows: readonly ParsedRow[]): string[] {
  const seen = new Map<string, number>()
  return rows.map((row) => {
    const day = row.date.toISOString().slice(0, 10)
    // A parcela entra à parte: a descrição é cortada em 40 caracteres e, numa compra parcelada,
    // data, valor e nome se repetem a cada fatura. Sem isso a parcela seguinte viraria duplicata.
    const installment = row.hints?.installment
    const part = installment ? `:p${installment.current}de${installment.total}` : ''
    const key = `${day}:${row.amountCents}:${normalizeForHash(row.description)}${part}`
    const occurrence = (seen.get(key) ?? 0) + 1
    seen.set(key, occurrence)
    return `${key}:${occurrence}`
  })
}
