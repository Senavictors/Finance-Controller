/** Recusa da conciliação, com mensagem segura para o dono. */
export class MatchingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MatchingError'
  }
}
