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

export const TRANSFER_ACCOUNTS_HELP =
  'Para linhas de transferenciasSemPar ou transferenciasPossiveis com gravado=false: identificador da linha e nome da outra conta do dono (nunca cartão). Pergunte a conta ao dono.'

const DUPLICATE_REASON = {
  TRANSFER_LEG: 'perna de transferência já registrada',
  CARD_PAYMENT: 'pagamento de fatura já registrado',
} as const

/** `motivo` de um item que já existe por outro caminho. */
export const duplicateReason = (reason: keyof typeof DUPLICATE_REASON | undefined) =>
  reason ? { motivo: DUPLICATE_REASON[reason] } : {}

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
  origem: pair.origin,
})

const REGISTER_HINT =
  'Se a contraparte for o próprio dono, peça para ele preencher Mais → Meus identificadores no app.'

/** O passo exato para cada par que a importação não juntou sozinha. */
function whatToDo(pair: ImportSettlements['possibleTransfers'][number]): string {
  const other = pair.outgoing ? pair.to.accountName : pair.from.accountName
  const resend = `reenvie com contasDasTransferencias=[{identificador, conta: "${other}"}]`
  const manual = pair.written ? 'aplicar_sugestao_de_transferencia com idSaida e idEntrada' : resend
  switch (pair.reason) {
    case 'OTHER_RECONCILED':
    case 'RECONCILED_PERIOD':
      return `O saldo de "${other}" já foi conferido e não é alterado sozinho. Com o ok do dono: desfazer_conferencia dessa conta, depois ${manual}, depois conferir_saldo.`
    default:
      return pair.written
        ? 'Confirme com o dono e use aplicar_sugestao_de_transferencia com idSaida e idEntrada.'
        : `Confirme a outra conta com o dono e ${resend}.`
  }
}

const UNPAIRED_TEXT = {
  NO_CANDIDATE: 'nenhuma conta sua combina com a linha',
  MANY_CANDIDATES: 'mais de uma conta pode ser a outra ponta',
  OTHER_SIDE_EXISTS: 'a outra conta já tem um lançamento de mesmo valor',
  NOT_ELIGIBLE: 'previsto ou conta ainda não criada',
} as const

function unpairedEntry(
  entry: ImportSettlements['unpairedTransfers'][number],
  ownerConfigured: boolean,
) {
  const base = {
    ...line(entry),
    direcao: entry.amountCents < 0 ? 'saida' : 'entrada',
    gravado: entry.written,
    contasCandidatas: entry.candidates.map((candidate) => candidate.accountName),
  }
  if (entry.written) {
    return {
      ...base,
      aviso: `Vira transferência sozinha quando o outro lado for importado.${ownerConfigured ? '' : ` ${REGISTER_HINT}`}`,
      oQueFazer: 'Importe o extrato da outra conta.',
    }
  }
  return {
    ...base,
    motivo: UNPAIRED_TEXT[entry.reason!],
    aviso:
      'Não foi gravado: o saldo da conta ficará diferente do banco nesse valor até a outra conta ser definida.',
    oQueFazer:
      entry.reason === 'NOT_ELIGIBLE'
        ? 'Crie a conta com criar_conta, se faltar, e reenvie; ou registre com criar_transferencia.'
        : 'Pergunte a outra conta ao dono e reenvie com contasDasTransferencias=[{identificador, conta}].',
  }
}

const NOT_WRITTEN_PAYMENT =
  'O saldo da conta ficará diferente do banco nesse valor até usar pagar_fatura.'

/** Quanto, somado em módulo, ficou sem gravar por pagamento pendente ou transferência sem par. */
function divergence(result: ImportSettlements): number {
  const lines = new Map<string, number>()
  for (const entry of result.pendingCardPayments) lines.set(entry.externalId, entry.amountCents)
  for (const entry of result.unpairedTransfers) {
    if (!entry.written) lines.set(entry.externalId, entry.amountCents)
  }
  for (const pair of result.possibleTransfers) {
    if (!pair.written) lines.set(pair.externalId, pair.amountSigned)
  }
  return [...lines.values()].reduce((sum, cents) => sum + Math.abs(cents), 0)
}

const refundLine = (entry: ImportSettlements['linkedRefunds'][number]) => ({
  ...line(entry),
  compra: {
    lancamentoId: entry.purchase.transactionId,
    data: entry.purchase.date,
    descricao: entry.purchase.description,
  },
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
      gravado: pair.written,
      oQueFazer: whatToDo(pair),
    })),
    transferenciasSemPar: result.unpairedTransfers.map((entry) =>
      unpairedEntry(entry, result.ownerConfigured),
    ),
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
      aviso: NOT_WRITTEN_PAYMENT,
      oQueFazer:
        entry.reason === 'RECONCILED_PERIOD'
          ? 'O cartão já foi conferido. Com o ok do dono: desfazer_conferencia do cartão, depois pagar_fatura com esta conta, data e valor, depois conferir_saldo.'
          : 'Chame pagar_fatura com o cartão que o dono indicar, esta conta, data e valor.',
    })),
    saldoDivergenteDoBanco: reais(divergence(result)),
    estornosVinculados: result.linkedRefunds.map(refundLine),
    estornosPossiveis: result.possibleRefunds.map((entry) => ({
      ...refundLine(entry),
      motivo: 'a compra está conferida e não foi vinculada',
      oQueFazer:
        'A compra não muda. Dê ao estorno a mesma categoria dela com atualizar_lancamento. Para vincular: desfazer_conferencia, desfazer_importacao e importar de novo.',
    })),
  }
}
