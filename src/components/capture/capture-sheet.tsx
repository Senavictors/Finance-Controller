'use client'

import { Sensitive } from '@/components/fc/privacy/sensitive'
import * as React from 'react'
import { useRouter } from 'next/navigation'

import { Banner, Button, Chip, Sheet, Skeleton, toast, useRevealError } from '@/components/fc'
import { useCapture } from '@/components/shell/capture-provider'

import { saveCapture, undoCapture } from './capture-api'
import { CaptureChips } from './capture-chips'
import { CapturePicker, PICKER_TITLES } from './capture-pickers'
import {
  INSTALLMENT_PRESETS,
  readDraft,
  resolveRequest,
  savedMessage,
  setInstallments,
  writeDraft,
  type PickerKind,
} from './capture-state'
import { RecentMerchants } from './recent-merchants'
import { StatementHint } from './statement-hint'
import { loadCaptureData, useCaptureDraft, useStatementPreview } from './use-capture-draft'

const storage = () => window.sessionStorage

/** Toque no botão não tira o foco do campo (o teclado continua aberto). */
const keepFocus = (event: React.MouseEvent) => event.preventDefault()

/** Sheet de captura global: uma linha de texto vira um lançamento (FC2-F2-04). */
export function CaptureSheet() {
  const { isOpen, setOpen } = useCapture()
  const router = useRouter()
  const { state, dispatch, view, context, memory, error } = useCaptureDraft()
  const preview = useStatementPreview(isOpen ? (view?.preview ?? null) : null)
  const [picker, setPicker] = React.useState<PickerKind | null>(null)
  const warningsId = React.useId()
  const formId = React.useId()
  const [saving, setSaving] = React.useState(false)
  const savingRef = React.useRef(false)
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const textRef = React.useRef(state.text)
  const openRef = React.useRef(isOpen)
  const wasOpen = React.useRef(false)

  // Foco na montagem do campo: antes do foco inicial do Dialog, que respeita o que já está dentro.
  const attachInput = React.useCallback((node: HTMLInputElement | null) => {
    inputRef.current = node
    node?.focus()
  }, [])

  React.useEffect(() => {
    textRef.current = state.text
    openRef.current = isOpen
  }, [state.text, isOpen])

  React.useEffect(() => {
    if (isOpen) {
      wasOpen.current = true
      dispatch({ type: 'restore', stored: readDraft(storage, Date.now()) })
      void loadCaptureData()
    } else if (wasOpen.current) {
      wasOpen.current = false
      writeDraft(storage, textRef.current, Date.now())
    }
  }, [isOpen, dispatch])

  const cardNotConfigured = Boolean(view?.cardNotConfigured || preview?.cardNotConfigured)
  const canSave = Boolean(view?.canSave) && !cardNotConfigured && !saving

  function changeOpen(open: boolean) {
    if (!open) setPicker(null)
    setOpen(open)
  }

  async function undo(undoToken: string) {
    const result = await undoCapture(undoToken)
    if (!result.ok) {
      toast({ message: result.error, tone: 'error' })
      return
    }
    router.refresh()
    void loadCaptureData()
    toast({ message: 'Desfeito', tone: 'success' })
  }

  async function save(another: boolean) {
    if (savingRef.current || !canSave || !view?.body || !view.signature) return
    savingRef.current = true
    setSaving(true)

    const { body, signature } = view
    const request = resolveRequest(state.request, signature, () => crypto.randomUUID())
    dispatch({ type: 'request', request })
    const result = await saveCapture({ ...body, clientRequestId: request.id })

    savingRef.current = false
    setSaving(false)
    if (!result.ok) {
      dispatch({ type: 'failed', message: result.error, signature })
      // Sheet já fechada: sem o aviso o dono acharia que salvou.
      if (!openRef.current) toast({ message: `Não salvou. ${result.error}`, tone: 'error' })
      return
    }

    dispatch({ type: 'saved', keep: another, accountId: body.accountId, date: body.date })
    textRef.current = ''
    writeDraft(storage, '', Date.now())
    router.refresh()
    const { undoToken } = result.data
    toast({
      message: savedMessage(body),
      tone: 'success',
      duration: 6000,
      action: { label: 'Desfazer', onPress: () => void undo(undoToken) },
    })
    if (another) {
      inputRef.current?.focus()
      void loadCaptureData()
    } else {
      changeOpen(false)
    }
  }

  function changeText(text: string) {
    dispatch({ type: 'text', text })
  }

  const failure =
    state.failure && state.failure.signature === view?.signature ? state.failure.message : null
  const showDraft = state.text !== '' || Object.keys(state.locks).length > 0
  const picking = picker !== null && view !== null && context !== null
  // A falha nasce acima do rodapé fixo: traz o aviso à vista.
  const formRef = useRevealError<HTMLFormElement>(failure)

  return (
    <Sheet
      open={isOpen}
      onOpenChange={changeOpen}
      title={picker ? PICKER_TITLES[picker] : 'Novo lançamento'}
      // Altura fixa na busca: a lista filtrada não faz o campo descer a cada letra.
      snap={picker === 'category' ? 'tall' : 'auto'}
      avoidKeyboard
      footer={
        picking ? null : (
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="glass"
              size="lg"
              disabled={!canSave}
              onMouseDown={keepFocus}
              onClick={() => void save(true)}
            >
              Salvar e outro
            </Button>
            <Button
              type="submit"
              form={formId}
              size="lg"
              loading={saving}
              disabled={!canSave}
              onMouseDown={keepFocus}
            >
              Salvar
            </Button>
          </div>
        )
      }
    >
      {picker && view && context ? (
        <CapturePicker
          picker={picker}
          view={view}
          context={context}
          recentCategoryIds={memory?.recent.flatMap((merchant) => merchant.categoryId ?? [])}
          onBack={() => setPicker(null)}
          onPick={(patch) => {
            dispatch({ type: 'lock', patch })
            setPicker(null)
          }}
        />
      ) : (
        <form
          id={formId}
          ref={formRef}
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void save(false)
          }}
        >
          <input
            ref={attachInput}
            type="text"
            aria-label="O que você quer lançar?"
            aria-invalid={view?.amountTooBig || undefined}
            aria-describedby={view?.amountTooBig ? warningsId : undefined}
            placeholder="mercado 45,90 nubank ontem"
            value={state.text}
            onChange={(event) => changeText(event.currentTarget.value)}
            readOnly={saving}
            maxLength={500}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="send"
            // `fc-text-h2` tem 22px: acima dos 16px em que o iOS daria zoom.
            className="fc-text-h2 rounded-fc-md border-fc-rim bg-fc-glass text-fc-text placeholder:text-fc-text-3 focus-visible:border-fc-iris aria-invalid:border-fc-out min-h-14 w-full min-w-0 border px-4 outline-none"
          />

          {error && (!context || !memory) ? (
            <Banner tone="out" title="Não foi possível carregar seus dados">
              <p>{error}</p>
              <Button variant="glass" onClick={() => void loadCaptureData()}>
                Tentar de novo
              </Button>
            </Banner>
          ) : null}

          {showDraft && !context && !error ? <Skeleton className="h-9" /> : null}

          {showDraft && view ? (
            <>
              <CaptureChips
                chips={view.chips}
                disabled={saving}
                onPick={setPicker}
                onUnlock={(key) => dispatch({ type: 'unlock', key })}
              />
              {view.reasons.length > 0 ? (
                <p className="fc-text-sub text-fc-text-3">{view.reasons.join(' · ')}</p>
              ) : null}
              {view.warnings.length > 0 ? (
                <ul
                  id={warningsId}
                  role="status"
                  className="fc-text-sub text-fc-pend flex flex-col gap-1"
                >
                  {view.warnings.map((warning) => (
                    <li key={warning}>
                      <Sensitive>{warning}</Sensitive>
                    </li>
                  ))}
                </ul>
              ) : null}

              {view.isCard && view.kind === 'EXPENSE' && context ? (
                <>
                  <div role="group" aria-label="Parcelas" className="flex flex-wrap gap-2">
                    {INSTALLMENT_PRESETS.map((count) => (
                      <Chip
                        key={count}
                        selected={view.installments === count}
                        disabled={saving}
                        onPress={() => changeText(setInstallments(state.text, count, context))}
                      >
                        {count === 1 ? 'À vista' : `${count}×`}
                      </Chip>
                    ))}
                  </div>
                  <StatementHint preview={preview} cardNotConfigured={cardNotConfigured} />
                </>
              ) : null}
            </>
          ) : null}

          {state.text === '' ? (
            <RecentMerchants
              recent={memory?.recent ?? []}
              onPick={(name) => {
                changeText(`${name} `)
                inputRef.current?.focus()
              }}
            />
          ) : null}

          {failure ? (
            <Banner tone="out" title="Não foi possível salvar">
              {failure}
            </Banner>
          ) : null}
        </form>
      )}
    </Sheet>
  )
}
