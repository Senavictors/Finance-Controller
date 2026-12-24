/** API pública do Inbox de revisão (FC2-F4-05). Não importa `@/server/db`. */
export * from './application/review-service'
export type { ReviewDeps, ReviewStateStore, ReviewStatePatch } from './application/ports'
export * from './domain/queue'
