'use client'

import { useState } from 'react'

import { Button, MoneyField, Sheet } from '@/components/fc'

export function FlexSheet({
  open,
  onOpenChange,
  flexCents,
  cushionCents,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  flexCents: number
  cushionCents: number
  onSave: (values: { flexCents: number; cushionCents: number }) => Promise<boolean>
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Editar flex">
      <FlexForm
        flexCents={flexCents}
        cushionCents={cushionCents}
        onSave={async (values) => {
          const saved = await onSave(values)
          if (saved) onOpenChange(false)
          return saved
        }}
      />
    </Sheet>
  )
}

function FlexForm({
  flexCents,
  cushionCents,
  onSave,
}: {
  flexCents: number
  cushionCents: number
  onSave: (values: { flexCents: number; cushionCents: number }) => Promise<boolean>
}) {
  const [flex, setFlex] = useState(flexCents)
  const [cushion, setCushion] = useState(cushionCents)
  const [saving, setSaving] = useState(false)

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={async (event) => {
        event.preventDefault()
        setSaving(true)
        await onSave({ flexCents: flex, cushionCents: cushion })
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
      <Button type="submit" size="lg" loading={saving}>
        Salvar
      </Button>
    </form>
  )
}
