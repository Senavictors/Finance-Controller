/** Detecção do formato pelo conteúdo, nunca pela extensão (RN-10 da FC2-F4-01). Domínio puro. */
import { decodeText, detectDelimiter } from './csv'

export type DetectedFormat = 'OFX' | 'CSV' | 'PDF'

export function detectFormat(bytes: Uint8Array): DetectedFormat | null {
  if (bytes.length === 0) return null
  const latin = new TextDecoder('windows-1252')
  if (latin.decode(bytes.subarray(0, 16)).includes('%PDF')) return 'PDF'

  const head = latin.decode(bytes.subarray(0, 65_536)).replace(/^(ï»¿)?\s*/, '')
  if (head.startsWith('OFXHEADER:') || /<OFX>/i.test(head)) return 'OFX'

  // windows-1252 decodifica qualquer byte: caracteres de controle denunciam binário.
  if (bytes.some((byte) => byte < 32 && byte !== 9 && byte !== 10 && byte !== 13)) return null
  return detectDelimiter(decodeText(bytes)) ? 'CSV' : null
}
