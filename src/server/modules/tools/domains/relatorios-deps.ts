/** Dependências reais das tools de relatórios (abre conexão ao importar). */
import { listPaidInstallmentInterest } from '@/server/modules/reports/infra/paid-installment-interest'
import { listReportTxns } from '@/server/modules/reports/service'

import type { RelatoriosDeps } from './relatorios'

export function getRelatoriosDeps(): RelatoriosDeps {
  return { listReportTxns, listPaidInstallmentInterest }
}
