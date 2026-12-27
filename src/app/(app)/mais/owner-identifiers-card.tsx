'use client'

/**
 * "Meus identificadores" (FC2-EX-21): nome e CNPJ do MEI do dono. Os valores só vão no corpo do
 * pedido; nada é guardado no navegador, colocado na URL nem registrado em log.
 */
import { useEffect, useState } from 'react'

import { Banner, Button, Field, GlassCard } from '@/components/fc'
import { INPUT_CLASS } from '@/components/importar/form-classes'

const URL = '/api/owner-identifiers'
const UNAVAILABLE = 'Não foi possível concluir. Tente de novo.'

const toLines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

type Status = { tone: 'info' | 'pend'; text: string } | null

export function OwnerIdentifiersCard() {
  const [names, setNames] = useState('')
  const [cnpjs, setCnpjs] = useState('')
  const [busy, setBusy] = useState(true)
  const [status, setStatus] = useState<Status>(null)

  async function send(method: 'GET' | 'PUT' | 'DELETE', done?: string) {
    setBusy(true)
    setStatus(null)
    try {
      const response = await fetch(URL, {
        method,
        cache: 'no-store',
        ...(method === 'PUT'
          ? {
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ names: toLines(names), cnpjs: toLines(cnpjs) }),
            }
          : {}),
      })
      const body = (await response.json().catch(() => null)) as {
        names?: string[]
        cnpjs?: string[]
        error?: string
      } | null
      if (!response.ok || !body?.names || !body.cnpjs) {
        setStatus({ tone: 'pend', text: body?.error ?? UNAVAILABLE })
        return
      }
      setNames(body.names.join('\n'))
      setCnpjs(body.cnpjs.join('\n'))
      if (done) setStatus({ tone: 'info', text: done })
    } catch {
      setStatus({ tone: 'pend', text: UNAVAILABLE })
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    // Carga inicial: o estado só muda depois da resposta.
    void Promise.resolve().then(() => send('GET'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <GlassCard as="section" aria-labelledby="owner-identifiers" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="owner-identifiers" className="fc-text-h2 text-fc-text">
          Meus identificadores
        </h2>
        <p className="fc-text-sub text-fc-text-2">
          Para reconhecer transferências entre as suas contas na importação; fica só no banco.
        </p>
      </div>
      <Field label="Meu nome" hint="Um por linha, como aparece no extrato.">
        {(control) => (
          <textarea
            {...control}
            rows={3}
            autoComplete="off"
            disabled={busy}
            value={names}
            onChange={(event) => setNames(event.currentTarget.value)}
            className={`${INPUT_CLASS} py-3`}
          />
        )}
      </Field>
      <Field label="CNPJ do MEI" hint="Um por linha. CPF não é necessário.">
        {(control) => (
          <textarea
            {...control}
            rows={2}
            autoComplete="off"
            inputMode="numeric"
            disabled={busy}
            value={cnpjs}
            onChange={(event) => setCnpjs(event.currentTarget.value)}
            className={`${INPUT_CLASS} py-3`}
          />
        )}
      </Field>
      {status ? <Banner tone={status.tone} title={status.text} /> : null}
      <div className="flex flex-col gap-2">
        <Button loading={busy} disabled={busy} onClick={() => void send('PUT', 'Salvo.')}>
          Salvar
        </Button>
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => void send('DELETE', 'Cadastro removido.')}
        >
          Remover
        </Button>
      </div>
    </GlassCard>
  )
}
