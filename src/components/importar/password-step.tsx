'use client'

import { useState } from 'react'

import { Button, Field, GlassCard } from '@/components/fc'

import { INPUT_CLASS } from './form-classes'

export function PasswordStep({
  error,
  onSubmit,
}: {
  error: string | null
  onSubmit: (password: string) => void
}) {
  const [password, setPassword] = useState('')

  return (
    <GlassCard>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (!password) return
          setPassword('')
          onSubmit(password)
        }}
      >
        <Field
          label="Senha do PDF"
          error={error ?? undefined}
          hint="Não guardamos a senha nem o arquivo."
        >
          {(control) => (
            <input
              {...control}
              type="password"
              autoComplete="off"
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              className={INPUT_CLASS}
            />
          )}
        </Field>
        {error ? (
          <p className="fc-text-sub text-fc-text-3">Não guardamos a senha nem o arquivo.</p>
        ) : null}
        <Button type="submit" disabled={!password}>
          Abrir PDF
        </Button>
      </form>
    </GlassCard>
  )
}
