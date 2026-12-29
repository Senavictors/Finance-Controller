'use client'

import { useState } from 'react'

import { Button, MoneyField, Sheet } from '@/components/fc'
import type { ApiFailure } from '@/lib/api-errors'

import { ErrorBanner, useSubmit } from './form-kit'

export interface FlexValues {
  flexCents: number
  /** Ausente não muda. */
  cushionCents?: number
  /** `null` limpa; ausente não muda. */
  expectedIncomeCents?: number | null
}

interface FlexProps {
  flexCents: number
  cushionCents: number
  expectedIncomeCents: number | null
  /** Devolve o erro da API, ou `null` quando salvou. */
  onSave: (values: FlexValues) => Promise<ApiFailure | null>
}

/** Nome no corpo da API -> campo do formulário. */
const FIELD_MAP = { flexCents: 'flex', cushionCents: 'cushion', expectedIncomeCents: 'income' }

export function FlexSheet({
  open,
  onOpenChange,
  onSave,
  ...current
}: FlexProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={current.flexCents > 0 ? 'Editar flex' : 'Definir flex'}
    >
      <FlexForm
        {...current}
        onSave={async (values) => {
          const error = await onSave(values)
          if (error === null) onOpenChange(false)
          return error
        }}
      />
    </Sheet>
  )
}

export function FlexForm({ flexCents, cushionCents, expectedIncomeCents, onSave }: FlexProps) {
  const [flex, setFlex] = useState(flexCents)
  const [cushion, setCushion] = useState(cushionCents)
  const [income, setIncome] = useState(expectedIncomeCents ?? 0)
  const { saving, errors, message, submit, formRef } = useSubmit(FIELD_MAP)

  return (
    <form
      ref={formRef}
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        const changed = income !== (expectedIncomeCents ?? 0)
        void submit(() =>
          onSave({
            flexCents: flex,
            cushionCents: cushion,
            ...(changed ? { expectedIncomeCents: income === 0 ? null : income } : {}),
          }),
        )
      }}
    >
      <MoneyField
        label="Flex do ciclo"
        error={errors.flex}
        valueCents={flex}
        onChangeCents={setFlex}
      />
      <MoneyField
        label="Colchão"
        error={errors.cushion}
        hint="Reserva de segurança que não entra no gasto."
        valueCents={cushion}
        onChangeCents={setCushion}
      />
      <MoneyField
        label="Renda esperada"
        error={errors.income}
        hint="Deste ciclo. Vazio deixa sem valor informado."
        valueCents={income}
        onChangeCents={setIncome}
      />
      <ErrorBanner message={message} />
      <Button type="submit" size="lg" loading={saving}>
        Salvar
      </Button>
    </form>
  )
}
