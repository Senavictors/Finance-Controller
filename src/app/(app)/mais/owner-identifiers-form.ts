/** Regras do formulário de identificadores, fora do componente para serem testadas. */
export const toLines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

/** Por que "Salvar" não pode enviar; `null` quando pode. Apagar é só por "Remover". */
export function saveRefusal(loaded: boolean, names: string, cnpjs: string): string | null {
  if (!loaded) return 'O cadastro não carregou. Recarregue antes de salvar.'
  if (toLines(names).length + toLines(cnpjs).length === 0) {
    return 'Nada para salvar. Para apagar o cadastro, use Remover.'
  }
  return null
}
