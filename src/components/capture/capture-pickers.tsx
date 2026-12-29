'use client'

import * as React from 'react'
import { ArrowLeft, Check } from 'lucide-react'

import { CategoryPicker } from '@/components/category-picker/category-picker'
import { Button, Field, ListRow, MoneyField } from '@/components/fc'

import {
  shiftDay,
  TYPE_LABELS,
  type CaptureContext,
  type CaptureView,
  type ContextAccount,
  type Locks,
  type PickerKind,
  type TypeChoice,
} from './capture-state'

export const PICKER_TITLES: Record<PickerKind, string> = {
  type: 'Tipo',
  amount: 'Valor',
  category: 'Categoria',
  account: 'Conta',
  toAccount: 'Conta de destino',
  date: 'Data',
}

const ACCOUNT_TYPES: Record<string, string> = {
  CHECKING: 'Conta corrente',
  SAVINGS: 'Poupança',
  WALLET: 'Carteira',
  INVESTMENT: 'Investimento',
  CREDIT_CARD: 'Cartão de crédito',
  BUSINESS: 'Conta PJ',
}

// Sem `fc-text-*` (15px): o campo herda os >= 16px do `globals.css`, sem zoom do iOS.
const INPUT_CLASS =
  'min-h-fc-touch w-full min-w-0 rounded-fc-sm border border-fc-rim bg-fc-glass px-4 text-fc-text outline-none focus-visible:border-fc-iris'

export type CapturePickerProps = {
  picker: PickerKind
  view: CaptureView
  context: CaptureContext
  /** Categorias dos lançamentos recentes, mais recente primeiro. */
  recentCategoryIds?: readonly string[]
  /** Trava os campos escolhidos e volta ao rascunho. */
  onPick: (patch: Locks) => void
  onBack: () => void
}

function check(selected: boolean) {
  return selected ? <Check aria-label="Selecionado" className="text-fc-iris size-5" /> : undefined
}

export function CapturePicker({
  picker,
  view,
  context,
  recentCategoryIds,
  onPick,
  onBack,
}: CapturePickerProps) {
  return (
    <div className="flex flex-col gap-2">
      <Button autoFocus variant="ghost" onClick={onBack} className="self-start">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Voltar
      </Button>

      {picker === 'type' ? (
        <div>
          {(Object.keys(TYPE_LABELS) as TypeChoice[]).map((type) => (
            <ListRow
              key={type}
              title={TYPE_LABELS[type]}
              trailing={check(view.typeChoice === type)}
              onPress={() => onPick({ type })}
            />
          ))}
        </div>
      ) : null}

      {picker === 'category' ? (
        <CategoryPicker
          categories={context.categories.filter((category) => category.type === view.categoryType)}
          selectedId={view.categoryId}
          suggestedIds={view.alternativeIds}
          recentIds={recentCategoryIds}
          allowNone
          onPick={(categoryId) => onPick({ categoryId })}
        />
      ) : null}

      {picker === 'account' || picker === 'toAccount' ? (
        <AccountList picker={picker} view={view} accounts={context.accounts} onPick={onPick} />
      ) : null}

      {picker === 'date' ? <DateOptions view={view} today={context.today} onPick={onPick} /> : null}

      {picker === 'amount' ? <AmountForm view={view} onPick={onPick} /> : null}
    </div>
  )
}

type ListProps = Pick<CapturePickerProps, 'view' | 'onPick'>

function AccountList({
  picker,
  view,
  accounts,
  onPick,
}: ListProps & { picker: 'account' | 'toAccount'; accounts: readonly ContextAccount[] }) {
  const transfer = view.kind === 'TRANSFER'
  // Transferência não sai nem entra em cartão (pagamento de fatura é outro fluxo).
  const options = accounts.filter(
    (account) =>
      !(transfer && account.type === 'CREDIT_CARD') &&
      !(picker === 'toAccount' && account.id === view.accountId),
  )
  const selected = picker === 'account' ? view.accountId : view.toAccountId

  return (
    <div>
      {options.map((account) => (
        <ListRow
          key={account.id}
          title={account.name}
          subtitle={ACCOUNT_TYPES[account.type]}
          trailing={check(selected === account.id)}
          onPress={() =>
            onPick(picker === 'account' ? { accountId: account.id } : { toAccountId: account.id })
          }
        />
      ))}
    </div>
  )
}

function DateOptions({ view, today, onPick }: ListProps & { today: string }) {
  const [date, setDate] = React.useState(view.date)
  return (
    <div className="flex flex-col gap-4">
      <div>
        {['Hoje', 'Ontem', 'Anteontem'].map((label, index) => {
          const value = shiftDay(today, -index)
          return (
            <ListRow
              key={label}
              title={label}
              trailing={check(view.date === value)}
              onPress={() => onPick({ date: value })}
            />
          )
        })}
      </div>
      <Field label="Outra data">
        {(control) => (
          <input
            {...control}
            type="date"
            value={date}
            onChange={(event) => setDate(event.currentTarget.value)}
            className={INPUT_CLASS}
          />
        )}
      </Field>
      <Button size="lg" disabled={!date} onClick={() => onPick({ date })}>
        Usar esta data
      </Button>
    </div>
  )
}

function AmountForm({ view, onPick }: ListProps) {
  const [cents, setCents] = React.useState(view.amountCents ?? 0)
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (cents > 0) onPick({ amountCents: cents })
      }}
    >
      <MoneyField label="Valor" name="amount" valueCents={cents} onChangeCents={setCents} />
      <Button type="submit" size="lg" disabled={cents <= 0}>
        Usar este valor
      </Button>
    </form>
  )
}
