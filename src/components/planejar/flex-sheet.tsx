'use client'

import { useState } from 'react'

import { Button, MoneyField, Sheet } from '@/components/fc'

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
  onSave: (values: FlexValues) => Promise<boolean>
}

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
          const saved = await onSave(values)
          if (saved) onOpenChange(false)
          return saved
        }}
      />
    </Sheet>
  )
}

export function FlexForm({ flexCents, cushionCents, expectedIncomeCents, onSave }: FlexProps) {
  const [flex, setFlex] = useState(flexCents)
  const [cushion, setCushion] = useState(cushionCents)
  const [income, setIncome] = useState(expectedIncomeCents ?? 0)
  const [saving, setSaving] = useState(false)

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={async (event) => {
        event.preventDefault()
        if (saving) return
        setSaving(true)
        const changed = income !== (expectedIncomeCents ?? 0)
        await onSave({
          flexCents: flex,
          cushionCents: cushion,
          ...(changed ? { expectedIncomeCents: income === 0 ? null : income } : {}),
        })
        setSaving(false)
      }}
    >
      <MoneyField label="Flex do ciclo" valueCents={flex} onChangeCents={setFlex} />
      <MoneyField
        label="Colchão"
        hint="Reserva de segurança que não entra no gasto."
        valueCents={cushion}
        onChangeCents={setCushion}
      />
      <MoneyField
        label="Renda esperada"
        hint="Deste ciclo. Vazio deixa sem valor informado."
        valueCents={income}
        onChangeCents={setIncome}
      />
      <Button type="submit" size="lg" loading={saving}>
        Salvar
      </Button>
    </form>
  )
}
