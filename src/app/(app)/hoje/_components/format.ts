/** Datas `YYYY-MM-DD` em `dd/mm`, sem passar por `Date` (não depende de fuso). */
export const shortDate = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

export const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`
