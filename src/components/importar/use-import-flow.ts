'use client'

/**
 * Máquina de estados da tela Importar. O reducer é puro (sem React, sem fetch); o hook no fim do
 * arquivo só liga o reducer ao envio. Arquivo e senha vivem apenas neste estado em memória.
 */
import { useEffect, useReducer, useRef } from 'react'

import type { CsvMapping, CsvMappingRequest, ImportKind, ImportResult } from './api-types'
import { sendImport, type ImportRequest } from './import-api'
import { errorMessage, validateFileSize } from './import-messages'

export type FlowStatus =
  | 'idle'
  | 'fileSelected'
  | 'previewing'
  | 'needsPassword'
  | 'needsMapping'
  | 'previewReady'
  | 'committing'
  | 'done'
  | 'error'

export type FlowStage = 'preview' | 'commit'

export interface FlowError {
  code: string
  message: string
  /** Etapa que falhou: define o que "Tentar de novo" repete. */
  stage: FlowStage
}

export type FlowFile = ImportRequest['file']

export interface FlowState {
  status: FlowStatus
  accountId: string | null
  file: FlowFile | null
  /** Tipo escolhido à mão; `null` deixa o servidor reconhecer. */
  kind: ImportKind | null
  /** Guardada até a gravação terminar (o POST definitivo precisa dela). */
  password: string
  passwordError: string | null
  mapping: CsvMapping | null
  mappingRequest: CsvMappingRequest | null
  mappingError: string | null
  preview: ImportResult | null
  /** Duplicados da prévia que o dono marcou para gravar mesmo assim. */
  forced: string[]
  /** Conta escolhida (id) para cada linha de transferência que ficou de fora. */
  transferAccounts: Record<string, string>
  /** Com o que já existe: id do lançamento a converter, ou `SEPARATE`. */
  transferActions: Record<string, string>
  /** O dono mandou gravar também o que cai em período conferido. */
  allowReconciled: boolean
  result: ImportResult | null
  error: FlowError | null
  /** Pedido em andamento; respostas de outros pedidos são descartadas. */
  requestId: number
}

export type FlowAction =
  | { type: 'SELECT_ACCOUNT'; accountId: string }
  | { type: 'SELECT_FILE'; file: FlowFile }
  | { type: 'CLEAR_FILE' }
  | { type: 'SET_KIND'; kind: ImportKind | null }
  | { type: 'SET_PASSWORD'; password: string }
  | { type: 'SET_MAPPING'; mapping: CsvMapping }
  | { type: 'EDIT_MAPPING' }
  | { type: 'PREVIEW_STARTED'; requestId: number }
  | { type: 'COMMIT_STARTED'; requestId: number }
  | { type: 'SUCCEEDED'; requestId: number; result: ImportResult }
  | { type: 'FAILED'; requestId: number; code: string; message?: string; details?: unknown }
  | { type: 'TOGGLE_FORCED'; externalId: string }
  | { type: 'TOGGLE_RECONCILED' }
  | { type: 'SET_TRANSFER_ACCOUNT'; externalId: string; accountId: string }
  | { type: 'SET_TRANSFER_ACTION'; externalId: string; action: string }
  | { type: 'RESET' }

export const initialFlowState: FlowState = {
  status: 'idle',
  accountId: null,
  file: null,
  kind: null,
  password: '',
  passwordError: null,
  mapping: null,
  mappingRequest: null,
  mappingError: null,
  preview: null,
  forced: [],
  transferAccounts: {},
  transferActions: {},
  allowReconciled: false,
  result: null,
  error: null,
  requestId: 0,
}

/** Escolha "o que já existe é outro movimento". */
export const SEPARATE = 'separate'

/** Volta ao começo mantendo a conta (e o contador de pedidos, para ignorar respostas antigas). */
function blank(state: FlowState): FlowState {
  return { ...initialFlowState, accountId: state.accountId, requestId: state.requestId }
}

function parseMappingRequest(details: unknown): CsvMappingRequest | null {
  if (!details || typeof details !== 'object') return null
  const { headers, sampleRows, suggestedMapping, delimiter, hasHeader, skipRows } =
    details as Partial<CsvMappingRequest>
  if (!Array.isArray(headers) || headers.length === 0) return null
  return {
    headers,
    sampleRows: Array.isArray(sampleRows) ? sampleRows : [],
    suggestedMapping: suggestedMapping ?? null,
    delimiter: delimiter === ';' || delimiter === ',' || delimiter === '\t' ? delimiter : null,
    hasHeader: hasHeader !== false,
    skipRows: typeof skipRows === 'number' && skipRows > 0 ? Math.floor(skipRows) : 0,
  }
}

/** Quantos lançamentos a gravação deve levar, dado o que o dono marcou. */
export function importableCount(
  preview: ImportResult | null,
  forced: readonly string[],
  allowReconciled: boolean,
  /** Linhas de fora que ganharam conta. */
  chosenTransfers = 0,
): number {
  // Forçado em período conferido não entra sem a liberação.
  const held = allowReconciled
    ? 0
    : (preview?.reconciledPeriodEntries ?? []).filter(
        (entry) => entry.needsForce && forced.includes(entry.externalId),
      ).length
  return (
    (preview?.counts.new ?? 0) +
    forced.length -
    held +
    chosenTransfers +
    (allowReconciled ? (preview?.skippedByReconciledPeriod ?? 0) : 0)
  )
}

export function canCommit(state: FlowState): boolean {
  const retrying = state.status === 'error' && state.error?.stage === 'commit'
  return (
    (state.status === 'previewReady' || retrying) &&
    state.file !== null &&
    state.accountId !== null &&
    importableCount(
      state.preview,
      state.forced,
      state.allowReconciled,
      Object.keys(state.transferAccounts).length,
    ) > 0
  )
}

function handleFailure(
  state: FlowState,
  action: Extract<FlowAction, { type: 'FAILED' }>,
): FlowState {
  const stage: FlowStage = state.status === 'committing' ? 'commit' : 'preview'
  const message = errorMessage(action.code, action.message)
  const settled = { ...state, error: null, passwordError: null, mappingError: null }

  if (action.code === 'PDF_PASSWORD_REQUIRED') {
    return { ...settled, status: 'needsPassword', password: '', preview: null }
  }
  if (action.code === 'PDF_PASSWORD_INVALID') {
    return {
      ...settled,
      status: 'needsPassword',
      password: '',
      preview: null,
      passwordError: message,
    }
  }
  if (action.code === 'MAPPING_REQUIRED') {
    const mappingRequest = parseMappingRequest(action.details)
    if (mappingRequest) {
      return { ...settled, status: 'needsMapping', mappingRequest, preview: null }
    }
  }
  if (action.code === 'MAPPING_INVALID' && state.mappingRequest) {
    return { ...settled, status: 'needsMapping', preview: null, mappingError: message }
  }
  return { ...settled, status: 'error', error: { code: action.code, message, stage } }
}

export function importFlowReducer(state: FlowState, action: FlowAction): FlowState {
  const committing = state.status === 'committing'
  const inFlight = committing || state.status === 'previewing'

  switch (action.type) {
    case 'SELECT_ACCOUNT': {
      if (committing || action.accountId === state.accountId) return state
      // Depois de concluir não há arquivo; a troca de conta só recomeça.
      const file = state.status === 'done' ? null : state.file
      return {
        ...blank(state),
        accountId: action.accountId,
        file,
        status: file ? 'fileSelected' : 'idle',
      }
    }
    case 'SELECT_FILE': {
      if (committing || !state.accountId) return state
      const invalid = validateFileSize(action.file.size)
      if (invalid) {
        return { ...blank(state), status: 'error', error: { ...invalid, stage: 'preview' } }
      }
      return { ...blank(state), status: 'fileSelected', file: action.file }
    }
    case 'CLEAR_FILE':
    case 'RESET':
      return committing ? state : blank(state)
    case 'SET_KIND':
      if (committing || !state.file) return state
      return { ...state, status: 'fileSelected', kind: action.kind, preview: null, error: null }
    case 'SET_PASSWORD':
      if (committing || !state.file) return state
      return { ...state, password: action.password, passwordError: null }
    case 'SET_MAPPING':
      if (committing || !state.file) return state
      return { ...state, mapping: action.mapping, mappingError: null }
    case 'EDIT_MAPPING':
      if (state.status !== 'previewReady' || !state.mappingRequest) return state
      return { ...state, status: 'needsMapping', preview: null }
    case 'PREVIEW_STARTED':
      if (committing || state.status === 'done' || !state.file || !state.accountId) return state
      return {
        ...state,
        status: 'previewing',
        requestId: action.requestId,
        preview: null,
        forced: [],
        transferAccounts: {},
        transferActions: {},
        allowReconciled: false,
        error: null,
        passwordError: null,
        mappingError: null,
      }
    case 'TOGGLE_FORCED':
      if (committing || !state.preview) return state
      return {
        ...state,
        forced: state.forced.includes(action.externalId)
          ? state.forced.filter((id) => id !== action.externalId)
          : [...state.forced, action.externalId],
      }
    case 'SET_TRANSFER_ACCOUNT': {
      if (committing || !state.preview) return state
      const transferAccounts = { ...state.transferAccounts }
      if (action.accountId) transferAccounts[action.externalId] = action.accountId
      else delete transferAccounts[action.externalId]
      // Outra conta: o que foi decidido sobre o existente deixa de valer.
      const transferActions = { ...state.transferActions }
      delete transferActions[action.externalId]
      return { ...state, transferAccounts, transferActions }
    }
    case 'SET_TRANSFER_ACTION':
      if (committing || !state.preview) return state
      return {
        ...state,
        transferActions: { ...state.transferActions, [action.externalId]: action.action },
      }
    case 'TOGGLE_RECONCILED':
      if (committing || !state.preview) return state
      return { ...state, allowReconciled: !state.allowReconciled }
    case 'COMMIT_STARTED':
      if (!canCommit(state)) return state
      return { ...state, status: 'committing', requestId: action.requestId, error: null }
    case 'SUCCEEDED':
      if (!inFlight || action.requestId !== state.requestId) return state
      if (committing) {
        // Gravou: solta o arquivo e a senha.
        return { ...blank(state), status: 'done', result: action.result }
      }
      return { ...state, status: 'previewReady', preview: action.result }
    case 'FAILED':
      if (!inFlight || action.requestId !== state.requestId) return state
      return handleFailure(state, action)
  }
}

function requestFrom(state: FlowState, dryRun: boolean): ImportRequest | null {
  if (!state.file || !state.accountId) return null
  return {
    file: state.file,
    accountId: state.accountId,
    dryRun,
    kind: state.kind,
    password: state.password,
    mapping: state.mapping,
    forceDuplicates: dryRun ? [] : state.forced,
    ...(!dryRun && Object.keys(state.transferAccounts).length > 0
      ? {
          transferAccounts: Object.entries(state.transferAccounts).map(([externalId, account]) => {
            const action = state.transferActions[externalId]
            return {
              externalId,
              account,
              ...(action === SEPARATE
                ? { separate: true }
                : action
                  ? { convertTransactionId: action }
                  : {}),
            }
          }),
        }
      : {}),
    ...(!dryRun && state.allowReconciled ? { allowReconciledPeriod: true } : {}),
  }
}

export function useImportFlow({ onImported }: { onImported: () => void }) {
  const [state, dispatch] = useReducer(importFlowReducer, initialFlowState)
  const sequence = useRef(0)
  const previewAbort = useRef<AbortController | null>(null)

  // Sair da tela cancela a prévia. A gravação confirmada não é cancelada.
  useEffect(() => () => previewAbort.current?.abort(), [])

  /** Aplica a ação e devolve o estado resultante, para enviar sem esperar o próximo render. */
  function apply(current: FlowState, action: FlowAction): FlowState {
    dispatch(action)
    return importFlowReducer(current, action)
  }

  async function send(current: FlowState, stage: FlowStage) {
    const requestId = ++sequence.current
    previewAbort.current?.abort()
    const started = apply(current, {
      type: stage === 'preview' ? 'PREVIEW_STARTED' : 'COMMIT_STARTED',
      requestId,
    })
    const request = requestFrom(started, stage === 'preview')
    if (started.requestId !== requestId || !request) return

    const controller = new AbortController()
    previewAbort.current = stage === 'preview' ? controller : null
    const outcome = await sendImport(request, controller.signal)
    if (controller.signal.aborted) return
    if (outcome.ok) {
      dispatch({ type: 'SUCCEEDED', requestId, result: outcome.data })
      if (stage === 'commit') onImported()
    } else {
      dispatch({
        type: 'FAILED',
        requestId,
        code: outcome.code,
        message: outcome.message,
        details: outcome.details,
      })
    }
  }

  function changeAndPreview(action: FlowAction) {
    const next = apply(state, action)
    // Ação sem efeito (ex.: a mesma conta) não interrompe a leitura em andamento.
    if (next === state) return
    previewAbort.current?.abort()
    if (next.file && next.status !== 'error') void send(next, 'preview')
  }

  return {
    state,
    selectAccount: (accountId: string) => changeAndPreview({ type: 'SELECT_ACCOUNT', accountId }),
    selectFile: (file: FlowFile) => changeAndPreview({ type: 'SELECT_FILE', file }),
    setKind: (kind: ImportKind | null) => changeAndPreview({ type: 'SET_KIND', kind }),
    submitPassword: (password: string) => changeAndPreview({ type: 'SET_PASSWORD', password }),
    submitMapping: (mapping: CsvMapping) => changeAndPreview({ type: 'SET_MAPPING', mapping }),
    toggleForced: (externalId: string) => dispatch({ type: 'TOGGLE_FORCED', externalId }),
    toggleReconciled: () => dispatch({ type: 'TOGGLE_RECONCILED' }),
    setTransferAccount: (externalId: string, accountId: string) =>
      dispatch({ type: 'SET_TRANSFER_ACCOUNT', externalId, accountId }),
    setTransferAction: (externalId: string, action: string) =>
      dispatch({ type: 'SET_TRANSFER_ACTION', externalId, action }),
    editMapping: () => dispatch({ type: 'EDIT_MAPPING' }),
    commit: () => void send(state, 'commit'),
    retry: () => void send(state, state.error?.stage ?? 'preview'),
    clearFile: () => {
      previewAbort.current?.abort()
      dispatch({ type: 'CLEAR_FILE' })
    },
    reset: () => dispatch({ type: 'RESET' }),
  }
}
