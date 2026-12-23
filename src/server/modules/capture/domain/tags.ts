/** `#tag` no início do texto ou depois de espaço. */
const TAG = /^#([\p{L}\p{N}_-]+)[)\]}"'”’.,;:!?]*$/u

/** Recebe o token com a grafia original; devolve a tag em minúsculas (acentos preservados). */
export function parseTag(token: string): string | null {
  const match = TAG.exec(token.normalize('NFC'))
  return match ? match[1].toLowerCase() : null
}
