/**
 * Execução única por chave (FC2-EX-04). A chave é reservada por insert único antes da ação;
 * quem perde a corrida não executa. Falha da ação libera a chave.
 */
export interface IdempotencyId {
  userId: string
  /** Operação dona da chave (até 50 caracteres). */
  scope: string
  /** Identificador enviado pelo cliente (até 200 caracteres). */
  key: string
}

export interface IdempotencyRepository {
  /** `null`: chave inexistente. `resultId: null`: reservada, sem resultado. */
  find(id: IdempotencyId): Promise<{ resultId: string | null } | null>
  /** Insert único; `false` se a chave já existe. */
  reserve(id: IdempotencyId): Promise<boolean>
  complete(id: IdempotencyId, resultId: string): Promise<void>
  /** Apaga só reservas sem resultado. */
  release(id: IdempotencyId): Promise<void>
}

export class IdempotencyPendingError extends Error {
  constructor() {
    super(
      'Uma operação com este clientRequestId está em andamento ou terminou sem registrar o resultado. Confira pela listagem antes de tentar de novo; só use outro clientRequestId se ela não tiver sido gravada.',
    )
    this.name = 'IdempotencyPendingError'
  }
}

export type RunOnce = (
  userId: string,
  scope: string,
  key: string,
  action: () => Promise<string>,
) => Promise<{ replayed: boolean; resultId: string }>

export function createRunOnce(repository: IdempotencyRepository): RunOnce {
  return async (userId, scope, key, action) => {
    const id = { userId, scope, key }
    const done = (await repository.find(id))?.resultId
    if (done != null) return { replayed: true, resultId: done }

    if (!(await repository.reserve(id))) {
      // Perdeu a corrida: a outra chamada pode já ter terminado.
      const winner = (await repository.find(id))?.resultId
      if (winner != null) return { replayed: true, resultId: winner }
      throw new IdempotencyPendingError()
    }

    let resultId: string
    try {
      resultId = await action()
    } catch (error) {
      await repository.release(id).catch(logFailure)
      throw error
    }
    // A ação já gravou: se registrar o resultado falhar, a reserva fica e barra a repetição.
    await repository.complete(id, resultId).catch(logFailure)
    return { replayed: false, resultId }
  }
}

function logFailure(error: unknown) {
  console.error('[idempotency] falha ao atualizar a chave', (error as Error).name)
}
