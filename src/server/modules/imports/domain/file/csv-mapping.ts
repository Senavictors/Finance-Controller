/** Mapeamento de colunas de um CSV (RN-12 da FC2-F4-01). Colunas são índices a partir de 0. */
import { z } from 'zod'

const column = z.number().int().min(0).max(199)

export const csvMappingSchema = z
  .object({
    delimiter: z.enum([';', ',', '\t']),
    encoding: z.enum(['utf-8', 'windows-1252']),
    /** Registros descartados antes do cabeçalho (ou dos dados, sem cabeçalho). */
    skipRows: z.number().int().min(0).max(100),
    hasHeader: z.boolean(),
    dateColumn: column,
    dateFormat: z.enum(['dd/MM/yyyy', 'yyyy-MM-dd', 'dd/MM/yy']),
    descriptionColumn: column,
    amountMode: z.enum(['SIGNED', 'DEBIT_CREDIT', 'ABS_WITH_TYPE']),
    amountColumn: column.optional(),
    debitColumn: column.optional(),
    creditColumn: column.optional(),
    typeColumn: column.optional(),
    /** Textos da coluna de tipo que indicam saída. */
    typeDebitValues: z.array(z.string().min(1).max(40)).max(20).optional(),
    /** Para extratos que listam gasto como valor positivo. */
    invertSign: z.boolean(),
    decimalSeparator: z.enum([',', '.']),
  })
  .superRefine((mapping, ctx) => {
    const required =
      mapping.amountMode === 'DEBIT_CREDIT'
        ? (['debitColumn', 'creditColumn'] as const)
        : mapping.amountMode === 'ABS_WITH_TYPE'
          ? (['amountColumn', 'typeColumn', 'typeDebitValues'] as const)
          : (['amountColumn'] as const)
    for (const field of required) {
      const value = mapping[field]
      if (value === undefined || (Array.isArray(value) && value.length === 0)) {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: `Campo obrigatório para o modo ${mapping.amountMode}.`,
        })
      }
    }
  })

export type CsvMapping = z.infer<typeof csvMappingSchema>
