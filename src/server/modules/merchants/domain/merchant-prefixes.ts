/**
 * Prefixos de adquirente/gateway removidos do começo da descrição (FC2-F4-03). Aplicados sobre o
 * texto já em maiúsculas e sem acento; só o primeiro que casar é removido.
 */
export const MERCHANT_PREFIXES: readonly RegExp[] = [
  /^PAGSEGURO\s*\*/,
  /^MERCADOPAGO\s*\*/,
  /^MERCPAGO\s*\*/,
  /^PAYPAL\s*\*/,
  /^GOOGLE\s*\*/,
  /^SUMUP\s*\*/,
  /^PAG\s*\*/,
  /^PG\s*\*/,
  /^DLO\s*\*/,
  /^DL\s*\*/,
  /^MP\s*\*/,
  /^EC\s*\*/,
  /^IZ\s*\*/,
  /^IFD\s*\*/,
  /^PAY\s+/,
]

export const BRAZILIAN_STATES: readonly string[] =
  'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')

/** Cidades que costumam vir coladas no fim da descrição de cartão. */
export const BRAZILIAN_CITIES: readonly string[] = [
  'SAO BERNARDO DO CAMPO',
  'SAO JOSE DOS CAMPOS',
  'SAO JOSE DO RIO PRETO',
  'RIO DE JANEIRO',
  'BELO HORIZONTE',
  'PORTO ALEGRE',
  'SANTO ANDRE',
  'JUIZ DE FORA',
  'JOAO PESSOA',
  'CAMPO GRANDE',
  'RIBEIRAO PRETO',
  'FLORIANOPOLIS',
  'UBERLANDIA',
  'GUARULHOS',
  'SAO PAULO',
  'FORTALEZA',
  'MANAUS',
  'CURITIBA',
  'GOIANIA',
  'SALVADOR',
  'BRASILIA',
  'CAMPINAS',
  'SOROCABA',
  'JUNDIAI',
  'OSASCO',
  'SANTOS',
  'NITEROI',
  'RECIFE',
  'BELEM',
  'NATAL',
  'MACEIO',
  'VITORIA',
  'CUIABA',
]
