/**
 * Reconhece o mesmo lançamento vindo por outro caminho (arquivo, lote normalizado, tela ou
 * tool), quando o `importHash` não coincide. O critério é o da importação de arquivo (conta,
 * data, valor, descrição normalizada, parcela e ocorrência). Domínio puro.
 */
import { normalizeForHash } from './file/import-hash'
import { stripSensitive } from './file/pdf/shared'
import { installmentFrom } from './file/rows-to-entries'
import { cleanDescription } from './file/types'

export interface ContentEntry {
  accountId: string
  date: Date
  /** Centavos, assinado. */
  amount: number
  /** Texto atual e, se houver, o original: basta um dos dois casar. */
  descriptions: ReadonlyArray<string | null>
  notes: string | null
}

export interface ContentMatches {
  /** Índice do lançamento novo -> id do existente que é o mesmo. */
  same: Map<number, string>
  /** Mesma conta, data e valor com outra descrição: só grava se o dono confirmar (FC2-EX-20). */
  possible: Map<number, string>
}

const slot = (entry: ContentEntry) =>
  `${entry.accountId}|${entry.date.toISOString().slice(0, 10)}|${entry.amount}`

const textKey = (text: string) => normalizeForHash(cleanDescription(text))

interface TextKeys {
  /** A descrição como está: números distintivos ("pedido 1111-1") contam. */
  raw: string[]
  /** Sem dados sensíveis, como o arquivo grava. */
  redacted: string[]
}

function textKeys(entry: ContentEntry): TextKeys {
  const texts = entry.descriptions.flatMap((text) => (text ? [text] : []))
  return {
    raw: texts.map(textKey),
    redacted: texts.map((text) => textKey(stripSensitive(text))),
  }
}

/**
 * A redação só vale contra um texto que já veio sem o dado (o gravado pelo arquivo): redigir os
 * dois lados igualaria descrições que diferem justamente nos números.
 */
const sameText = (a: TextKeys, b: TextKeys) =>
  a.raw.some((key) => b.raw.includes(key) || b.redacted.includes(key)) ||
  a.redacted.some((key) => b.raw.includes(key))

/** `"2/10"` quando o lançamento diz qual parcela é; parcelas diferentes nunca são o mesmo. */
function installmentOf(entry: ContentEntry): string | null {
  for (const text of [entry.notes, ...entry.descriptions]) {
    if (!text) continue
    const label = installmentFrom(text)
    if (label) return `${label.current}/${label.total}`
    const suffix = /\((\d{1,2})\/(\d{1,2})\)\s*$/.exec(text)
    if (suffix) return `${Number(suffix[1])}/${Number(suffix[2])}`
  }
  return null
}

/**
 * Cada existente absorve no máximo um novo: duas compras iguais no mesmo dia continuam sendo
 * duas quando só uma já está gravada.
 */
export function matchByContent(
  incoming: ReadonlyArray<{ index: number; entry: ContentEntry }>,
  /** `onlyPossible`: só levanta suspeita, nunca é tratado como o mesmo. */
  existing: ReadonlyArray<ContentEntry & { id: string; onlyPossible?: boolean }>,
): ContentMatches {
  const bySlot = new Map<
    string,
    Array<{ id: string; keys: TextKeys; part: string | null; onlyPossible: boolean }>
  >()
  for (const item of existing) {
    const list = bySlot.get(slot(item)) ?? []
    list.push({
      id: item.id,
      keys: textKeys(item),
      part: installmentOf(item),
      onlyPossible: item.onlyPossible === true,
    })
    bySlot.set(slot(item), list)
  }

  const used = new Set<string>()
  const same = new Map<number, string>()
  const open: Array<{ index: number; key: string; part: string | null }> = []
  for (const { index, entry } of incoming) {
    const part = installmentOf(entry)
    const keys = textKeys(entry)
    const found = (bySlot.get(slot(entry)) ?? []).find(
      (item) =>
        !used.has(item.id) &&
        !item.onlyPossible &&
        (part === null || item.part === null || part === item.part) &&
        sameText(keys, item.keys),
    )
    if (found) {
      used.add(found.id)
      same.set(index, found.id)
    } else {
      open.push({ index, key: slot(entry), part })
    }
  }

  const possible = new Map<number, string>()
  for (const { index, key, part } of open) {
    const found = (bySlot.get(key) ?? []).find(
      (item) => !used.has(item.id) && (part === null || item.part === null || part === item.part),
    )
    if (found) {
      used.add(found.id)
      possible.set(index, found.id)
    }
  }
  return { same, possible }
}
