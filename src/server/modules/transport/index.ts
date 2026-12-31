/**
 * API pública do módulo `transport` (FC2-EX-37; ADR-034) para a tela, as ações e as tools. Não
 * importa `@/server/db`: use `getTransportDeps()` de `./infra/default-deps` na borda.
 * Documentação: `docs/domain/transporte.md`.
 */
export { getTransportOverview } from './application/get-transport-overview'
export {
  MAX_MARK_ITEMS,
  markTransportPurpose,
  type MarkPurposeInput,
  type MarkPurposeResult,
} from './application/mark-purpose'
export type {
  MarkPurposeDeps,
  TransportCategoryReader,
  TransportDeps,
  TransportIncomeReader,
  TransportOverviewDeps,
} from './application/ports'
export {
  TRANSPORT_CATEGORY_KEY,
  transportCategoryIds,
  transportTreeIds,
  type TransportCategory,
} from './domain/categories'
export { TransportError, isTransportError, type TransportErrorCode } from './domain/errors'
export {
  computeTransportOverview,
  type TransportDays,
  type TransportIncomeRule,
  type TransportItem,
  type TransportLine,
  type TransportOverview,
  type TransportOverviewInput,
} from './domain/overview'
export { purposeOf, withPurpose, type Purpose } from './domain/purpose'
