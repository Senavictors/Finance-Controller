/**
 * O que a importação reconheceu ou deixou de fora (FC2-EX-20), nos nomes do conector. Mesmo
 * formato em `importar_arquivo` e `importar_lancamentos`. Só traduz.
 */
import type { ImportSettlements } from '@/server/modules/imports/application/import-file'
import type {
  ImportedLine,
  ImportedTransfer,
  PossibleDuplicate,
} from '@/server/modules/imports/application/import-entries'

import { reais } from './kit'

export const CONFIRM_DUPLICATES_HELP =
  'identificador de itens de possiveisDuplicados que o dono confirmou serem outro lançamento; sem isso eles não são gravados.'

const line = (entry: ImportedLine) => ({
  identificador: entry.externalId,
  data: entry.date,
  valor: reais(entry.amountCents),
  descricao: entry.description,
  conta: entry.account,
})

export const possibleDuplicate = (entry: PossibleDuplicate) => ({
  identificador: entry.externalId,
  data: entry.date,
  valor: reais(entry.amountCents),
  descricao: entry.description,
  lancamentoId: entry.transactionId,
  descricaoExistente: entry.existing[0]?.description ?? null,
  motivo:
    entry.reason === 'DAY_SUM'
      ? `soma de ${entry.existing.length} lançamentos do dia`
      : 'mesmo valor no dia',
  lancamentosExistentes: entry.existing.map((item) => ({
    id: item.transactionId,
    data: item.date,
    valor: reais(item.amountCents),
    descricao: item.description,
  })),
  confirmado: entry.confirmed,
})

const transfer = (pair: ImportedTransfer) => ({
  identificador: pair.externalId,
  de: pair.from.accountName,
  para: pair.to.accountName,
  valor: reais(pair.amountCents),
  dataSaida: pair.from.date,
  dataEntrada: pair.to.date,
  descricaoSaida: pair.from.description,
  descricaoEntrada: pair.to.description,
  idSaida: pair.outgoingId,
  idEntrada: pair.incomingId,
})

const TRANSFER_REASON = {
  AMBIGUOUS: 'há mais de um par possível',
  OTHER_RECONCILED: 'o outro lado está conciliado',
  WEAK: 'só um dos lados fala em transferência',
  RECONCILED_PERIOD: 'converter mudaria um saldo já conferido',
  REFUSED: 'a conversão automática não foi feita',
} as const

const PAYMENT_REASON = {
  NO_STATEMENT: 'nenhuma fatura fechada em que o valor caiba',
  AMBIGUOUS: 'mais de uma fatura possível',
  RECONCILED_PERIOD: 'o cartão tem período já conferido',
  REFUSED: 'o pagamento foi recusado',
} as const

export function settlementReport(result: ImportSettlements) {
  return {
    foraPorPossivelDuplicado: result.skippedByPossibleDuplicate,
    transferenciasReconhecidas: result.recognizedTransfers.map(transfer),
    transferenciasPossiveis: result.possibleTransfers.map((pair) => ({
      ...transfer(pair),
      motivo: TRANSFER_REASON[pair.reason],
    })),
    transferenciasSemPar: result.unpairedTransfers.map((entry) => ({
      ...line(entry),
      aviso: 'Vira transferência sozinha quando o outro lado for importado.',
    })),
    pagamentosDeFaturaReconhecidos: result.recognizedCardPayments.map((entry) => ({
      ...line(entry),
      cartao: entry.card,
      idFatura: entry.statementId,
      fatura: entry.statementKey,
      lancamentoId: entry.transactionId,
    })),
    pagamentosDeFaturaPendentes: result.pendingCardPayments.map((entry) => ({
      ...line(entry),
      motivo: PAYMENT_REASON[entry.reason],
      cartoesCandidatos: entry.candidates.map((candidate) => ({
        cartao: candidate.card,
        faturas: candidate.statements.map((statement) => ({
          idFatura: statement.statementId,
          fatura: statement.statementKey,
          emAberto: reais(statement.openCents),
          vencimento: statement.dueDate,
        })),
      })),
      instrucao:
        'Não foi gravado. Pergunte o cartão ao dono e use pagar_fatura com esta conta, data e valor.',
    })),
    estornosVinculados: result.linkedRefunds.map((entry) => ({
      ...line(entry),
      compra: {
        lancamentoId: entry.purchase.transactionId,
        data: entry.purchase.date,
        descricao: entry.purchase.description,
      },
    })),
  }
}
