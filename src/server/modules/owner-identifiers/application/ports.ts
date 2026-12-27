import type { OwnerIdentifiers } from '../domain/identifiers'

export interface OwnerIdentifiersRepository {
  find(userId: string): Promise<OwnerIdentifiers | null>
  save(userId: string, value: OwnerIdentifiers): Promise<void>
  remove(userId: string): Promise<void>
}
