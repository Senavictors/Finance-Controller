'use client'

import { useState } from 'react'

import { Banner, Button, Field, GlassCard, Segmented } from '@/components/fc'

import type { CsvMapping, CsvMappingRequest } from './api-types'
import { buildCsvMapping, initialCsvForm, type CsvFormValues } from './csv-mapping-form'
import { INPUT_CLASS } from './form-classes'

type ColumnKey =
  | 'dateColumn'
  | 'descriptionColumn'
  | 'amountColumn'
  | 'debitColumn'
  | 'creditColumn'

const SAMPLE_LIMIT = 5

export function CsvMapper({
  request,
  current,
  error,
  onSubmit,
}: {
  request: CsvMappingRequest
  /** Mapeamento já enviado, para não perder as escolhas quando ele é recusado. */
  current: CsvMapping | null
  error: string | null
  onSubmit: (mapping: CsvMapping) => void
}) {
  const { headers, sampleRows, suggestedMapping } = request
  const base = current ?? suggestedMapping
  const [values, setValues] = useState<CsvFormValues>(() => initialCsvForm(base))
  const [localError, setLocalError] = useState<string | null>(null)

  const set = <K extends keyof CsvFormValues>(key: K, value: CsvFormValues[K]) => {
    setLocalError(null)
    setValues((previous) => ({ ...previous, [key]: value }))
  }

  // Sem cabeçalho, `headers` é a primeira linha de dados: o rótulo é a posição da coluna.
  const columnLabel = (index: number) =>
    (request.hasHeader && headers[index]?.trim()) || `Coluna ${index + 1}`

  const columnSelect = (key: ColumnKey, label: string) => (
    <Field label={label}>
      {(control) => (
        <select
          {...control}
          value={values[key] ?? ''}
          onChange={(event) =>
            set(key, event.currentTarget.value === '' ? null : Number(event.currentTarget.value))
          }
          className={INPUT_CLASS}
        >
          <option value="">Escolher coluna</option>
          {headers.map((_, index) => (
            <option key={index} value={index}>
              {columnLabel(index)}
            </option>
          ))}
        </select>
      )}
    </Field>
  )

  const modes: { value: CsvMapping['amountMode']; label: string }[] = [
    { value: 'SIGNED', label: 'Um valor' },
    { value: 'DEBIT_CREDIT', label: 'Débito e crédito' },
    ...(suggestedMapping?.amountMode === 'ABS_WITH_TYPE'
      ? [{ value: 'ABS_WITH_TYPE' as const, label: 'Valor e tipo' }]
      : []),
  ]

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <GlassCard padding="sm" className="min-w-0">
        <div
          role="region"
          aria-label="Amostra da planilha"
          tabIndex={0}
          className="focus-visible:outline-fc-iris overflow-x-auto outline-none focus-visible:outline-2"
        >
          <table className="fc-text-sub w-full text-left whitespace-nowrap">
            <thead>
              <tr>
                {headers.map((_, index) => (
                  <th
                    key={index}
                    scope="col"
                    className="border-fc-divider text-fc-text border-b p-2"
                  >
                    {columnLabel(index)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sampleRows.slice(0, SAMPLE_LIMIT).map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {headers.map((_, index) => (
                    <td
                      key={index}
                      className="border-fc-divider text-fc-text-2 max-w-48 truncate border-b p-2"
                    >
                      {row[index]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </GlassCard>

      <GlassCard>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            const built = buildCsvMapping(values, base, request)
            if (built.ok) onSubmit(built.mapping)
            else setLocalError(built.error)
          }}
        >
          {(localError ?? error) ? <Banner tone="pend" title={localError ?? error} /> : null}

          {columnSelect('dateColumn', 'Data')}
          {columnSelect('descriptionColumn', 'Descrição')}
          <Segmented
            label="Como o valor aparece"
            options={modes}
            value={values.amountMode}
            onChange={(mode) => set('amountMode', mode)}
          />
          {values.amountMode === 'DEBIT_CREDIT' ? (
            <>
              {columnSelect('debitColumn', 'Débito (saídas)')}
              {columnSelect('creditColumn', 'Crédito (entradas)')}
            </>
          ) : (
            columnSelect('amountColumn', 'Valor')
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field label="Formato da data">
              {(control) => (
                <select
                  {...control}
                  value={values.dateFormat}
                  onChange={(event) =>
                    set('dateFormat', event.currentTarget.value as CsvMapping['dateFormat'])
                  }
                  className={INPUT_CLASS}
                >
                  <option value="dd/MM/yyyy">31/12/2030</option>
                  <option value="dd/MM/yy">31/12/30</option>
                  <option value="yyyy-MM-dd">2030-12-31</option>
                </select>
              )}
            </Field>
            <Field label="Centavos com">
              {(control) => (
                <select
                  {...control}
                  value={values.decimalSeparator}
                  onChange={(event) =>
                    set(
                      'decimalSeparator',
                      event.currentTarget.value as CsvMapping['decimalSeparator'],
                    )
                  }
                  className={INPUT_CLASS}
                >
                  <option value=",">Vírgula</option>
                  <option value=".">Ponto</option>
                </select>
              )}
            </Field>
          </div>

          <label className="fc-text-body text-fc-text min-h-fc-touch flex items-center gap-3">
            <input
              type="checkbox"
              checked={values.invertSign}
              onChange={(event) => set('invertSign', event.currentTarget.checked)}
              className="accent-fc-iris size-5 shrink-0"
            />
            Gastos aparecem como valores positivos
          </label>

          <Button type="submit">Ler com estas colunas</Button>
        </form>
      </GlassCard>
    </div>
  )
}
