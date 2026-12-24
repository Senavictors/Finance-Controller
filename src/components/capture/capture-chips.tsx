import * as React from 'react'

import { CategoryIcon, Chip } from '@/components/fc'

import type { ChipModel, LockKey, PickerKind } from './capture-state'

export type CaptureChipsProps = {
  chips: readonly ChipModel[]
  onPick: (picker: PickerKind) => void
  onUnlock: (key: LockKey) => void
  disabled?: boolean
}

/** O rascunho interpretado: cada chip abre o seletor do campo; o "x" destrava. */
export function CaptureChips({ chips, onPick, onUnlock, disabled }: CaptureChipsProps) {
  return (
    <div
      aria-live="polite"
      aria-label="Rascunho interpretado"
      role="group"
      className="flex flex-wrap items-center gap-2"
    >
      {chips.map((chip) => {
        const { picker, lockKey } = chip
        return (
          <Chip
            key={chip.key}
            tone={chip.missing ? 'pend' : 'neutral'}
            selected={chip.locked}
            className={chip.missing ? 'border-dashed' : undefined}
            leading={
              chip.icon ? (
                <CategoryIcon
                  size="sm"
                  icon={chip.icon.icon ?? undefined}
                  colorKey={chip.icon.colorKey}
                />
              ) : undefined
            }
            aria-label={picker ? `${chip.field}: ${chip.label}. Trocar` : undefined}
            disabled={picker ? disabled : undefined}
            onPress={picker ? () => onPick(picker) : undefined}
            onRemove={chip.locked && lockKey && !disabled ? () => onUnlock(lockKey) : undefined}
            removeLabel={`Destravar ${chip.field.toLocaleLowerCase('pt-BR')}`}
          >
            <span className="block max-w-48 truncate">{chip.label}</span>
          </Chip>
        )
      })}
    </div>
  )
}
