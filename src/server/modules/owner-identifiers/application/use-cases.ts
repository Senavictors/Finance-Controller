/** Ler, salvar e remover o cadastro. Nenhuma mensagem de erro repete o valor informado. */
import { z } from 'zod'

import { NO_IDENTIFIERS, isValidCnpj, type OwnerIdentifiers } from '../domain/identifiers'
import type { OwnerIdentifiersRepository } from './ports'

export const MAX_NAMES = 10
export const MAX_CNPJS = 5

const name = z
  .string()
  .transform((value) => value.replace(/\s+/g, ' ').trim())
  .pipe(
    z
      .string()
      .min(3, 'Cada nome precisa de 3 a 120 caracteres.')
      .max(120, 'Cada nome precisa de 3 a 120 caracteres.'),
  )

const cnpj = z
  .string()
  // Só pontuação de CNPJ sai; letra ou outro sinal invalida.
  .transform((value) => value.replace(/[\s./-]/g, ''))
  .refine(isValidCnpj, 'CNPJ inválido: confira os 14 dígitos.')

export const ownerIdentifiersSchema = z.object({
  names: z.array(name).max(MAX_NAMES, `Informe até ${MAX_NAMES} nomes.`),
  cnpjs: z.array(cnpj).max(MAX_CNPJS, `Informe até ${MAX_CNPJS} CNPJs.`),
})

export async function getOwnerIdentifiers(
  repo: OwnerIdentifiersRepository,
  userId: string,
): Promise<OwnerIdentifiers> {
  return (await repo.find(userId)) ?? { ...NO_IDENTIFIERS }
}

export async function saveOwnerIdentifiers(
  repo: OwnerIdentifiersRepository,
  userId: string,
  input: unknown,
): Promise<OwnerIdentifiers> {
  const parsed = ownerIdentifiersSchema.parse(input)
  const value = { names: [...new Set(parsed.names)], cnpjs: [...new Set(parsed.cnpjs)] }
  if (value.names.length + value.cnpjs.length === 0) await repo.remove(userId)
  else await repo.save(userId, value)
  return value
}

export async function removeOwnerIdentifiers(
  repo: OwnerIdentifiersRepository,
  userId: string,
): Promise<void> {
  await repo.remove(userId)
}
