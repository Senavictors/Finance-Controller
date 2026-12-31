'use client'

import { useState } from 'react'

import { Button, Chip, Field, MoneyField, Sheet } from '@/components/fc'
import type { BudgetBucket, BudgetLineView, PlanView } from '@/server/modules/budget'

import type { ApiFailure } from '@/lib/api-errors'

import { ancestorIds, type CategoryParents } from './category-parents'
import { ErrorBanner, useSubmit } from './form-kit'
import { BUCKET_LABEL, INPUT_CLASS } from './ui'

/** Nome no corpo da API -> campo do formulário. */
const FIELD_MAP = { categoryId: 'category', label: 'label', plannedCents: 'amount' }

const BUCKETS: BudgetBucket[] = ['FIXED', 'NON_MONTHLY', 'FLEX']

const BUCKET_HINT: Record<BudgetBucket, string> = {
  FIXED: 'O gasto desta categoria sai do Flex. Use para parcela de empréstimo e DAS.',
  NON_MONTHLY: 'Informe o valor do ano; o ciclo reserva a parte dele e a categoria sai do Flex.',
  FLEX: 'Separa um limite para a categoria. Aumentar este limite diminui o de Lazer e outros.',
}

export interface LineBody {
  bucket: BudgetBucket
  categoryId: string | null
  label: string
  plannedCents: number
}

export type SaveLine = (line: BudgetLineView | null, body: LineBody) => Promise<ApiFailure | null>

interface LineProps {
  /** `null`: cria. */
  line: BudgetLineView | null
  /** Linhas do ciclo: uma categoria só entra em uma. */
  lines: BudgetLineView[]
  categories: PlanView['categories']
  /** `null`: parentesco desconhecido (a leitura da árvore falhou). */
  categoryParents?: CategoryParents | null
  onSave: SaveLine
}

export function LineSheet({
  open,
  onOpenChange,
  ...props
}: LineProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={props.line ? 'Editar linha' : 'Nova linha'}
      snap="tall"
    >
      <LineForm
        {...props}
        key={props.line?.id ?? 'new'}
        onSave={async (line, body) => {
          const error = await props.onSave(line, body)
          if (error === null) onOpenChange(false)
          return error
        }}
      />
    </Sheet>
  )
}

/** Linha que é limite (FLEX com valor) na categoria ancestral mais próxima. */
function enclosingLimit(
  categoryId: string,
  lines: BudgetLineView[],
  parents: CategoryParents,
): BudgetLineView | undefined {
  for (const id of ancestorIds(categoryId, parents)) {
    const found = lines.find(
      (item) => item.bucket === 'FLEX' && item.categoryId === id && item.plannedCents > 0,
    )
    if (found) return found
  }
}

export function LineForm({ line, lines, categories, categoryParents = {}, onSave }: LineProps) {
  const [bucket, setBucket] = useState<BudgetBucket>(line?.bucket ?? 'FIXED')
  const [categoryId, setCategoryId] = useState(line?.categoryId ?? '')
  const [label, setLabel] = useState(line?.label ?? '')
  const [plannedCents, setPlannedCents] = useState(line?.plannedCents ?? 0)
  const { saving, errors, message, fail, submit, formRef } = useSubmit(FIELD_MAP)

  const used = new Set(lines.filter((item) => item.id !== line?.id).map((item) => item.categoryId))
  const options = categories.filter(
    (category) => category.type === 'EXPENSE' && !used.has(category.id),
  )
  const categoryName = categories.find((category) => category.id === categoryId)?.name

  const enclosing =
    bucket === 'FLEX' && categoryId && categoryParents
      ? enclosingLimit(categoryId, lines, categoryParents)
      : undefined
  const hint =
    bucket === 'FLEX' && categoryParents === null
      ? 'Separa um limite para a categoria.'
      : BUCKET_HINT[bucket]

  return (
    <form
      ref={formRef}
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        const name = label.trim() || categoryName
        if (bucket === 'FLEX' && !categoryId) return fail({ category: 'Escolha a categoria.' })
        if (!name) return fail({ label: 'Informe o nome ou escolha uma categoria.' })
        if (plannedCents <= 0) return fail({ amount: 'Informe o valor.' })
        void submit(() =>
          onSave(line, { bucket, categoryId: categoryId || null, label: name, plannedCents }),
        )
      }}
    >
      <div role="group" aria-label="Tipo de linha" className="flex flex-wrap gap-2">
        {BUCKETS.map((option) => (
          <Chip key={option} selected={bucket === option} onPress={() => setBucket(option)}>
            {BUCKET_LABEL[option]}
          </Chip>
        ))}
      </div>
      <p className="fc-text-sub text-fc-text-2">
        {enclosing
          ? `Fica dentro do limite de ${enclosing.label} e não muda Lazer e outros.`
          : hint}
      </p>
      <Field label="Categoria" error={errors.category}>
        {(control) => (
          <select
            {...control}
            value={categoryId}
            onChange={(event) => setCategoryId(event.currentTarget.value)}
            className={INPUT_CLASS}
          >
            <option value="">Sem categoria</option>
            {categoryId && !options.some((category) => category.id === categoryId) ? (
              <option value={categoryId}>{categoryName ?? 'Categoria atual'}</option>
            ) : null}
            {options.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Nome" error={errors.label} hint="Vazio usa o nome da categoria.">
        {(control) => (
          <input
            {...control}
            type="text"
            autoComplete="off"
            maxLength={80}
            value={label}
            onChange={(event) => setLabel(event.currentTarget.value)}
            placeholder={categoryName ?? 'Ex.: IPVA'}
            className={INPUT_CLASS}
          />
        )}
      </Field>
      <MoneyField
        label={bucket === 'NON_MONTHLY' ? 'Valor por ano' : 'Valor no ciclo'}
        error={errors.amount}
        valueCents={plannedCents}
        onChangeCents={setPlannedCents}
      />
      <ErrorBanner message={message} />
      <Button type="submit" size="lg" loading={saving}>
        Salvar
      </Button>
    </form>
  )
}
