/**
 * O que a importação reconheceu ou deixou de fora (FC2-EX-20), nos nomes do conector. Mesmo
 * formato em `importar_arquivo` e `importar_lancamentos`. Só traduz.
 */
import { z } from 'zod'

import type { ImportSettlements } from '@/server/modules/imports/application/import-file'
import type {
  ImportedLine,
  ImportedTransfer,
  PossibleDuplicate,
  TransferChoice,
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
  'Outra conta das linhas com gravado=false (nunca cartão). Pergunte ao dono. Siga o oQueFazer quando houver lancamentosExistentes.'

/** Teto de identificadores confirmados por chamada: o tamanho máximo do lote. */
export const MAX_CONFIRMED = 2000

export const transferChoicesSchema = z
  .array(
    z.object({
      identificador: z.string().min(1).max(300),
      conta: z.string().min(1).max(60),
      converterLancamentoId: z
        .string()
        .min(1)
        .max(100)
        .optional()
        .describe('Lançamento existente que vira uma das pontas.'),
      doisMovimentos: z
        .boolean()
        .optional()
        .describe('true: o existente é outro movimento; cria a transferência.'),
    }),
  )
  .max(100)

export const toTransferChoices = (
  choices: z.infer<typeof transferChoicesSchema> | undefined,
): TransferChoice[] | undefined =>
  choices?.map((choice) => ({
    externalId: choice.identificador,
    account: choice.conta,
    convertTransactionId: choice.converterLancamentoId,
    separate: choice.doisMovimentos,
  }))

export const OFFSET_HELP =
  'Pula itens de possiveisDuplicados (vêm 100 por vez; use se haMaisPossiveisDuplicados).'

/** Total e continuação da lista de possíveis duplicados. */
export const possibleDuplicatesPage = (
  total: number,
  hasMore: boolean,
  offset: number | undefined,
) => ({
  totalPossiveisDuplicados: total,
  haMaisPossiveisDuplicados: hasMore,
  ...(hasMore
    ? {
        instrucaoPossiveisDuplicados: `Há mais: simule de novo com offsetPossiveisDuplicados=${(offset ?? 0) + 100}, ou importe um período menor.`,
      }
    : {}),
})

const DUPLICATE_REASON = {
  TRANSFER_LEG: 'perna de transferência já registrada',
  CARD_PAYMENT: 'pagamento de fatura já registrado',
} as const

/** `motivo` de um item que já existe por outro caminho. */
export const duplicateReason = (reason: keyof typeof DUPLICATE_REASON | undefined) =>
  reason ? { motivo: DUPLICATE_REASON[reason] } : {}

const POSSIBLE_REASON = {
  SAME_AMOUNT: 'mesmo valor no dia',
  CARD_PAYMENT_NEAR_DATE: 'pagamento de fatura já registrado em data próxima',
  TRANSFER_LEG_NEAR_DATE: 'perna de transferência já registrada em data próxima',
} as const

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
      : POSSIBLE_REASON[entry.reason],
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
  de: pair.from.accountName || null,
  para: pair.to.accountName || null,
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

type Existing = NonNullable<ImportSettlements['unpairedTransfers'][number]['existing']>

const existingSides = (sides: Existing | undefined) =>
  sides && sides.length > 0
    ? {
        lancamentosExistentes: sides.map((side) => ({
          id: side.transactionId,
          conta: side.account,
          data: side.date,
          valor: reais(side.amountCents),
          descricao: side.description,
          conferido: side.reconciled,
        })),
      }
    : {}

const CONVERT_OR_SEPARATE =
  'Pergunte ao dono. Se o lançamento existente for a outra ponta: contasDasTransferencias=[{identificador, conta, converterLancamentoId: id dele}]. Se forem dois movimentos: {identificador, conta, doisMovimentos: true}.'

/** O passo exato para cada par que a importação não juntou sozinha. */
function whatToDo(pair: ImportSettlements['possibleTransfers'][number]): string {
  const other = pair.outgoing ? pair.to.accountName : pair.from.accountName
  const resend = `reenvie com contasDasTransferencias=[{identificador, conta: "${other}"}]`
  const manual = pair.written ? 'aplicar_sugestao_de_transferencia com idSaida e idEntrada' : resend
  switch (pair.reason) {
    case 'ALREADY_RECORDED': {
      const reopen = pair.existing?.some((side) => side.reconciled)
        ? 'O existente está conferido: antes, desfazer_conferencia dessa conta (com o ok do dono). '
        : ''
      return `Esta linha já está gravada como lançamento comum. ${reopen}Pergunte a outra conta ao dono e reenvie com contasDasTransferencias=[{identificador, conta, converterLancamentoId: id do existente}], que o converte em transferência. Forçar não vale aqui.`
    }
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
    ...existingSides(entry.existing),
    aviso:
      'Não foi gravado: o saldo da conta ficará diferente do banco nesse valor até a outra conta ser definida.',
    oQueFazer: entry.existing?.length
      ? CONVERT_OR_SEPARATE
      : entry.reason === 'NOT_ELIGIBLE'
        ? 'Crie a conta com criar_conta, se faltar, e reenvie; ou registre com criar_transferencia.'
        : 'Pergunte a outra conta ao dono e reenvie com contasDasTransferencias=[{identificador, conta}].',
  }
}

const NOT_WRITTEN_PAYMENT =
  'O saldo da conta ficará diferente do banco nesse valor até usar pagar_fatura.'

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
  ALREADY_RECORDED: 'a linha já está gravada como lançamento comum',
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
      ...existingSides(pair.existing),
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
    saldoDivergenteDoBanco: reais(result.leftOutCents),
    estornosVinculados: result.linkedRefunds.map(refundLine),
    estornosPossiveis: result.possibleRefunds.map((entry) => ({
      ...refundLine(entry),
      motivo: 'a compra está conferida e não foi vinculada',
      oQueFazer:
        'A compra não muda. Dê ao estorno a mesma categoria dela com atualizar_lancamento. Para vincular: desfazer_conferencia, desfazer_importacao e importar de novo.',
    })),
  }
}
