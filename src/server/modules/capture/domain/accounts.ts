/** Reconhecimento de contas por apelido: palavra inteira, o apelido mais longo vence (RN-08). */
import {
  EXPENSE_VERBS,
  INCOME_NOUNS,
  INCOME_VERBS,
  PIX_WORD,
  REFUND_WORDS,
  TRANSFER_SEPARATORS,
  TRANSFER_WORDS,
} from './keywords'
import { foldText, tokenize, type Token } from './normalize'
import type { AccountRef } from './types'

export type AccountMatch = {
  from: number
  to: number
  /** Mais de um id quando contas diferentes dividem o mesmo apelido. */
  ids: string[]
}

export type AliasIndex = Map<string, { words: string[]; ids: string[] }>

/**
 * O índice é refeito a cada tecla; tokenizar os apelidos é o custo dominante, e o resultado
 * só depende do texto.
 */
const aliasWords = new Map<string, string[]>()

function wordsOf(alias: string): string[] {
  let words = aliasWords.get(alias)
  if (!words) {
    words = tokenize(alias).map((token) => token.core)
    aliasWords.set(alias, words)
  }
  return words
}

/** Apelidos (e nomes) de todas as contas, já normalizados. */
export function buildAliasIndex(accounts: AccountRef[]): AliasIndex {
  const index: AliasIndex = new Map()
  for (const account of accounts) {
    for (const alias of [account.name, ...account.aliases]) {
      const words = wordsOf(alias)
      const key = words.join(' ')
      // Apelido só numérico engoliria o valor da compra.
      if (key === '' || /^[\d.,]+$/.test(key)) continue
      const entry = index.get(key) ?? { words, ids: [] }
      if (!entry.ids.includes(account.id)) entry.ids.push(account.id)
      index.set(key, entry)
    }
  }
  return index
}

export function findAccounts(
  tokens: Token[],
  index: AliasIndex,
  free: (i: number) => boolean,
): AccountMatch[] {
  const candidates: (AccountMatch & { length: number })[] = []
  for (const [key, { words, ids }] of index) {
    for (let from = 0; from + words.length <= tokens.length; from++) {
      const fits = words.every((word, k) => free(from + k) && tokens[from + k].core === word)
      if (fits) candidates.push({ from, to: from + words.length - 1, ids, length: key.length })
    }
  }
  candidates.sort((a, b) => b.length - a.length || a.from - b.from)

  const chosen: AccountMatch[] = []
  for (const { from, to, ids } of candidates) {
    if (chosen.every((other) => to < other.from || from > other.to)) chosen.push({ from, to, ids })
  }
  return chosen.sort((a, b) => a.from - b.from)
}

/** Contas citadas em um texto livre, na ordem em que aparecem. */
export function matchAccounts(text: string, accounts: AccountRef[]): AccountMatch[] {
  return findAccounts(tokenize(text), buildAliasIndex(accounts), () => true)
}

/**
 * Palavras de nome de conta que não viram apelido sozinhas: são comuns no texto de uma
 * compra (`mercado`) ou já têm função no parser.
 */
const GENERIC_WORDS: ReadonlySet<string> = new Set([
  ...['de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na', 'com'],
  ...['conta', 'cartao', 'credito', 'debito', 'banco', 'bank', 'corrente', 'poupanca'],
  ...['mercado', 'pago', 'dia', 'hoje', 'ontem', 'vezes', 'reais'],
  ...EXPENSE_VERBS,
  ...INCOME_VERBS,
  ...INCOME_NOUNS,
  ...REFUND_WORDS,
  ...TRANSFER_WORDS,
  ...TRANSFER_SEPARATORS,
  PIX_WORD,
])

/** Pontuação separa palavras: `Nubank - PJ` e `Cartão (Nubank)` têm duas cada. */
const WORD_BREAK = /[^\p{L}\p{N}]+/u
const HAS_LETTER = /\p{L}/u

export type AccountSource = {
  id: string
  name: string
  type: AccountRef['type']
  issuerKey?: string | null
}

/**
 * Deriva os apelidos a partir do que o banco guarda (não há coluna `aliases`): o nome
 * inteiro (como está e só com as palavras), o `issuerKey` de uso único e as palavras
 * exclusivas do nome.
 */
export function buildAccountRefs(accounts: AccountSource[]): AccountRef[] {
  const described = accounts.map((account) => {
    const name = foldText(account.name)
    const words = name.split(WORD_BREAK).filter(Boolean)
    const issuer = foldText((account.issuerKey ?? '').replace(/[-_]+/g, ' '))
    return { account, name, words, joined: words.join(' '), issuer }
  })

  return described.map(({ account, name, words, joined, issuer }) => {
    const others = described.filter((other) => other.account.id !== account.id)
    const otherWords = new Set(others.flatMap((other) => other.words))
    const issuerTaken = others.some((other) =>
      [other.issuer, other.name, other.joined].includes(issuer),
    )

    const aliases = new Set<string>()
    // Nome só de pontuação não vira apelido.
    if (words.length > 0) aliases.add(name)
    // Palavras só numéricas, mesmo reunidas (`10/12`), engoliriam valor ou data.
    if (HAS_LETTER.test(joined)) aliases.add(joined)
    if (issuer && !issuerTaken) aliases.add(issuer)
    for (const word of words) {
      if (word.length >= 2 && !otherWords.has(word) && !GENERIC_WORDS.has(word)) aliases.add(word)
    }
    return { id: account.id, name: account.name, type: account.type, aliases: [...aliases] }
  })
}
