import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CsvMapping, ImportResult } from './api-types'
import { buildImportForm, sendImport } from './import-api'
import {
  canCommit,
  importFlowReducer,
  initialFlowState,
  type FlowAction,
  type FlowState,
} from './use-import-flow'

const file = { name: 'sintetico.ofx', size: 100 } as File
const otherFile = { name: 'outro.ofx', size: 200 } as File

const result = (patch: Partial<ImportResult['counts']> = {}): ImportResult => ({
  dryRun: true,
  kind: 'OFX',
  batchId: null,
  counts: { total: 3, new: 2, duplicate: 1, ignored: 0, error: 0, uncategorized: 1, ...patch },
  period: null,
  warnings: [],
  duplicateEntries: [],
  possibleDuplicates: [],
  statement: null,
})

const mapping: CsvMapping = {
  delimiter: ';',
  encoding: 'utf-8',
  skipRows: 0,
  hasHeader: true,
  dateColumn: 0,
  dateFormat: 'dd/MM/yyyy',
  descriptionColumn: 1,
  amountMode: 'SIGNED',
  amountColumn: 2,
  invertSign: false,
  decimalSeparator: ',',
}

const run = (actions: FlowAction[], from: FlowState = initialFlowState) =>
  actions.reduce(importFlowReducer, from)

const selected = () =>
  run([
    { type: 'SELECT_ACCOUNT', accountId: 'a' },
    { type: 'SELECT_FILE', file },
  ])
const previewing = () => run([{ type: 'PREVIEW_STARTED', requestId: 1 }], selected())
const ready = (patch?: Partial<ImportResult['counts']>) =>
  run([{ type: 'SUCCEEDED', requestId: 1, result: result(patch) }], previewing())
const committing = () => run([{ type: 'COMMIT_STARTED', requestId: 2 }], ready())
const failed = (code: string, from = previewing(), details?: unknown) =>
  run([{ type: 'FAILED', requestId: from.requestId, code, details }], from)

describe('transferência sem par', () => {
  it('só há o que gravar depois de escolher a conta', () => {
    const none = ready({ new: 0 })
    expect(canCommit(none)).toBe(false)
    const chosen = run(
      [{ type: 'SET_TRANSFER_ACCOUNT', externalId: 'sintetico-linha', accountId: 'b' }],
      none,
    )
    expect(canCommit(chosen)).toBe(true)
    const cleared = run(
      [{ type: 'SET_TRANSFER_ACCOUNT', externalId: 'sintetico-linha', accountId: '' }],
      chosen,
    )
    expect(canCommit(cleared)).toBe(false)
  })
})

describe('fluxo feliz', () => {
  it('idle → fileSelected → previewing → previewReady → committing → done', () => {
    expect(run([{ type: 'SELECT_ACCOUNT', accountId: 'a' }]).status).toBe('idle')
    expect(selected().status).toBe('fileSelected')
    expect(previewing().status).toBe('previewing')
    expect(ready().status).toBe('previewReady')
    expect(committing().status).toBe('committing')
    const done = run([{ type: 'SUCCEEDED', requestId: 2, result: result() }], committing())
    expect(done.status).toBe('done')
    expect(done.file).toBeNull()
    expect(done.result?.counts.new).toBe(2)
  })

  it('não seleciona arquivo sem conta', () => {
    expect(run([{ type: 'SELECT_FILE', file }])).toBe(initialFlowState)
  })

  it('não grava quando não há nada novo', () => {
    const state = ready({ new: 0, duplicate: 3 })
    expect(canCommit(state)).toBe(false)
    expect(run([{ type: 'COMMIT_STARTED', requestId: 2 }], state)).toBe(state)
  })

  it('"importar outro" volta a idle mantendo a conta', () => {
    const done = run([{ type: 'SUCCEEDED', requestId: 2, result: result() }], committing())
    const again = run([{ type: 'RESET' }], done)
    expect(again).toMatchObject({ status: 'idle', accountId: 'a', file: null, result: null })
  })
})

describe('arquivo inválido', () => {
  it.each([
    [4 * 1024 * 1024 + 1, 'FILE_TOO_LARGE'],
    [0, 'FILE_EMPTY'],
  ])('barra tamanho %i no navegador', (size, code) => {
    const state = run([
      { type: 'SELECT_ACCOUNT', accountId: 'a' },
      { type: 'SELECT_FILE', file: { name: 'x.pdf', size } as File },
    ])
    expect(state).toMatchObject({ status: 'error', file: null })
    expect(state.error?.code).toBe(code)
  })

  it('aceita exatamente 4 MB', () => {
    const state = run([
      { type: 'SELECT_ACCOUNT', accountId: 'a' },
      { type: 'SELECT_FILE', file: { name: 'x.pdf', size: 4 * 1024 * 1024 } as File },
    ])
    expect(state.status).toBe('fileSelected')
  })
})

describe('senha do PDF', () => {
  it('PDF_PASSWORD_REQUIRED pede a senha, sem mensagem de erro', () => {
    expect(failed('PDF_PASSWORD_REQUIRED')).toMatchObject({
      status: 'needsPassword',
      passwordError: null,
      file,
    })
  })

  it('PDF_PASSWORD_INVALID avisa senha incorreta, limpa a senha e mantém o arquivo', () => {
    const sent = run(
      [
        { type: 'SET_PASSWORD', password: 'segredo-ficticio' },
        { type: 'PREVIEW_STARTED', requestId: 3 },
      ],
      failed('PDF_PASSWORD_REQUIRED'),
    )
    const state = failed('PDF_PASSWORD_INVALID', sent)
    expect(state).toMatchObject({ status: 'needsPassword', password: '', file, accountId: 'a' })
    expect(state.passwordError).toMatch(/Senha incorreta/)
  })

  it('a senha dura até a gravação e é limpa depois dela', () => {
    const state = run(
      [
        { type: 'SET_PASSWORD', password: 'segredo-ficticio' },
        { type: 'PREVIEW_STARTED', requestId: 1 },
        { type: 'SUCCEEDED', requestId: 1, result: result() },
        { type: 'COMMIT_STARTED', requestId: 2 },
      ],
      selected(),
    )
    expect(state.password).toBe('segredo-ficticio')
    expect(run([{ type: 'SUCCEEDED', requestId: 2, result: result() }], state).password).toBe('')
  })
})

describe('mapeamento CSV', () => {
  const details = {
    headers: ['data', 'texto', 'valor'],
    sampleRows: [['01/01/2030', 'exemplo', '1,00']],
    suggestedMapping: mapping,
    delimiter: ',' as const,
    hasHeader: false,
    skipRows: 2,
  }

  it('MAPPING_REQUIRED leva a needsMapping com cabeçalhos, amostra e sugestão', () => {
    const state = failed('MAPPING_REQUIRED', previewing(), details)
    expect(state.status).toBe('needsMapping')
    expect(state.mappingRequest).toEqual(details)
  })

  it('sem detalhes vira erro', () => {
    expect(failed('MAPPING_REQUIRED').status).toBe('error')
  })

  it('MAPPING_INVALID volta ao mapeador com a mensagem e as escolhas', () => {
    const sent = run(
      [
        { type: 'SET_MAPPING', mapping },
        { type: 'PREVIEW_STARTED', requestId: 4 },
      ],
      failed('MAPPING_REQUIRED', previewing(), details),
    )
    const state = failed('MAPPING_INVALID', sent)
    expect(state).toMatchObject({ status: 'needsMapping', mapping })
    expect(state.mappingError).toBeTruthy()
  })

  it('da prévia dá para voltar e ajustar as colunas', () => {
    const state = run(
      [
        { type: 'SET_MAPPING', mapping },
        { type: 'PREVIEW_STARTED', requestId: 5 },
        { type: 'SUCCEEDED', requestId: 5, result: result() },
        { type: 'EDIT_MAPPING' },
      ],
      failed('MAPPING_REQUIRED', previewing(), details),
    )
    expect(state).toMatchObject({ status: 'needsMapping', preview: null })
  })
})

describe('erros recuperáveis', () => {
  it('falha de rede na prévia preserva conta e arquivo e permite repetir', () => {
    const state = failed('NETWORK')
    expect(state).toMatchObject({ status: 'error', accountId: 'a', file })
    expect(state.error).toMatchObject({ stage: 'preview', message: 'Sem conexão. Tente de novo.' })
    expect(run([{ type: 'PREVIEW_STARTED', requestId: 9 }], state).status).toBe('previewing')
  })

  it('falha ao gravar preserva a prévia e repete a gravação', () => {
    const state = failed('INTERNAL_ERROR', committing())
    expect(state.error?.stage).toBe('commit')
    expect(state.preview).not.toBeNull()
    expect(state.file).toBe(file)
    expect(run([{ type: 'COMMIT_STARTED', requestId: 3 }], state).status).toBe('committing')
  })

  it('usa a frase do servidor quando ela vem', () => {
    const state = run(
      [{ type: 'FAILED', requestId: 1, code: 'NO_ROWS', message: 'Frase do servidor.' }],
      previewing(),
    )
    expect(state.error?.message).toBe('Frase do servidor.')
  })
})

describe('troca de conta, arquivo e respostas antigas', () => {
  it('trocar a conta descarta a prévia e mantém o arquivo', () => {
    const state = run([{ type: 'SELECT_ACCOUNT', accountId: 'b' }], ready())
    expect(state).toMatchObject({ status: 'fileSelected', accountId: 'b', preview: null, file })
  })

  it('trocar o arquivo descarta a prévia, a senha e o mapeamento', () => {
    const state = run([{ type: 'SELECT_FILE', file: otherFile }], { ...ready(), password: 'x' })
    expect(state).toMatchObject({ preview: null, password: '', mapping: null, file: otherFile })
  })

  it('trocar o tipo descarta a prévia', () => {
    const state = run([{ type: 'SET_KIND', kind: 'CSV' }], ready())
    expect(state).toMatchObject({ status: 'fileSelected', kind: 'CSV', preview: null })
  })

  it('ignora a resposta de um pedido antigo', () => {
    const state = run(
      [
        { type: 'SELECT_FILE', file: otherFile },
        { type: 'PREVIEW_STARTED', requestId: 2 },
      ],
      previewing(),
    )
    expect(run([{ type: 'SUCCEEDED', requestId: 1, result: result() }], state)).toBe(state)
    expect(run([{ type: 'FAILED', requestId: 1, code: 'NETWORK' }], state)).toBe(state)
  })

  it('durante a gravação nada é trocado', () => {
    const state = committing()
    for (const action of [
      { type: 'SELECT_ACCOUNT', accountId: 'b' },
      { type: 'SELECT_FILE', file: otherFile },
      { type: 'CLEAR_FILE' },
      { type: 'RESET' },
    ] satisfies FlowAction[]) {
      expect(run([action], state)).toBe(state)
    }
  })
})

describe('envio (fetch simulado)', () => {
  afterEach(() => vi.unstubAllGlobals())

  const request = { file: new File(['x'], 'sintetico.csv'), accountId: 'a', dryRun: true }

  it('manda multipart, sem nada na URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(result()))
    vi.stubGlobal('fetch', fetchMock)
    const outcome = await sendImport({ ...request, password: 's', mapping, kind: 'CSV' })
    expect(outcome.ok).toBe(true)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/imports')
    const form = init.body as FormData
    expect(form.get('dryRun')).toBe('true')
    expect(form.get('accountId')).toBe('a')
    expect(form.get('kind')).toBe('CSV')
    expect(form.get('password')).toBe('s')
    expect(JSON.parse(String(form.get('mapping')))).toEqual(mapping)
  })

  it('devolve o erro tipado do servidor', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(Response.json({ error: 'Frase.', code: 'NO_ROWS' }, { status: 422 })),
    )
    expect(await sendImport(request)).toMatchObject({
      ok: false,
      code: 'NO_ROWS',
      message: 'Frase.',
    })
  })

  it('413 sem JSON vira FILE_TOO_LARGE e rede caída vira NETWORK', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('x', { status: 413 })))
    expect(await sendImport(request)).toMatchObject({ code: 'FILE_TOO_LARGE' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(await sendImport(request)).toMatchObject({ code: 'NETWORK' })
  })
})

describe('duplicados marcados para gravar', () => {
  const toggle: FlowAction = { type: 'TOGGLE_FORCED', externalId: 'sintetico-item' }

  it('habilita a gravação, desmarca no segundo toque e zera numa nova prévia', () => {
    const state = ready({ new: 0 })
    expect(canCommit(state)).toBe(false)
    const marked = run([toggle], state)
    expect(marked.forced).toEqual(['sintetico-item'])
    expect(canCommit(marked)).toBe(true)
    expect(run([toggle], marked).forced).toEqual([])
    expect(run([{ type: 'PREVIEW_STARTED', requestId: 2 }], marked).forced).toEqual([])
  })

  it('vai no formulário só quando há marcados', () => {
    const request = { file: new File(['x'], 'sintetico.ofx'), accountId: 'a', dryRun: false }
    expect(buildImportForm(request).has('forceDuplicates')).toBe(false)
    expect(
      buildImportForm({ ...request, forceDuplicates: ['sintetico-item'] }).get('forceDuplicates'),
    ).toBe('["sintetico-item"]')
  })
})
