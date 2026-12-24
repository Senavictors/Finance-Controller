/**
 * Nome de estabelecimento a partir da descrição crua do banco, para somar a mesma loja mesmo
 * quando o extrato escreve de jeitos diferentes. Puro e conservador: na dúvida, mantém o texto.
 */

const BANK_PREFIX =
  /^(?:estorno|compra no (?:d[ée]bito|cr[ée]dito)|transfer[êe]ncia (?:enviada|recebida)(?: pelo pix)?|pagamento de boleto efetuado|reembolso recebido pelo pix|pix (?:enviado|recebido))\s*[-:]\s*/i
const GATEWAY_PREFIX = /^(?:dl|pg|ec|mp|pag|sumup|pagseguro|mercadopago)\s*\*\s*/i

/** Marcas que aparecem com muitas grafias; a primeira expressão que casar define o nome. */
const BRANDS: ReadonlyArray<[RegExp, string]> = [
  [/\buber\s*eats\b/i, 'Uber Eats'],
  [/\buber(?:\b|rides?\b|trip\b)/i, 'Uber'],
  [/^99\b|\b99\s?(?:app|pop|tecnologia|taxi)\b/i, '99'],
  [/\bi\s?food\b|^ifd\b/i, 'iFood'],
  [/\brappi\b/i, 'Rappi'],
  [/\bmercado\s?livre\b|\bmercadolivre\b/i, 'Mercado Livre'],
  [/\bamazon\b|\bamzn\b/i, 'Amazon'],
  [/\bshopee\b/i, 'Shopee'],
  [/\bnetflix\b/i, 'Netflix'],
  [/\bspotify\b/i, 'Spotify'],
]

export function merchantName(description: string): string {
  let text = description.trim().replace(/\s+/g, ' ')
  for (let guard = 0; guard < 4 && BANK_PREFIX.test(text); guard += 1) {
    text = text.replace(BANK_PREFIX, '')
  }
  // Pix e boleto: "Nome - documento - banco (0000)" => só o nome.
  if (text.includes(' - ')) text = text.split(' - ')[0]!.trim()
  text = text.replace(GATEWAY_PREFIX, '')

  for (const [pattern, name] of BRANDS) if (pattern.test(text)) return name

  // "LOJA *DETALHE" => "LOJA" (quando o que vem antes do asterisco é um nome de verdade).
  const star = text.indexOf('*')
  if (star >= 0) {
    const before = text.slice(0, star).trim()
    const after = text.slice(star + 1).trim()
    text = before.replace(/[^\p{L}]/gu, '').length >= 3 ? before : after || before
  }

  // "Loja LOJA" => "Loja".
  const words = text.split(' ')
  const deduped = words.filter(
    (word, index) =>
      index === 0 ||
      word.toLocaleLowerCase('pt-BR') !== words[index - 1]!.toLocaleLowerCase('pt-BR'),
  )
  return deduped.join(' ').trim() || description.trim()
}

export function merchantKey(description: string): string {
  return merchantName(description)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
}
