import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { ImportError } from '../domain/errors'
import { FileImportError, MAX_IMPORT_FILE_BYTES } from '../domain/file/types'
import { mapImportErrorToHttp, readImportRequest } from './file-route'

function request(fields: Record<string, string | Blob>, headers?: Record<string, string>) {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.append(name, value)
  return new Request('http://localhost/api/imports', { method: 'POST', body: form, headers })
}

async function codeOf(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    return error instanceof FileImportError ? error.code : (error as Error).name
  }
  return 'sem erro'
}

describe('readImportRequest', () => {
  it('lê arquivo, conta, tipo, senha, mapeamento e dryRun do multipart', async () => {
    const input = await readImportRequest(
      request({
        file: new Blob(['Data;Descrição;Valor\n']),
        accountId: 'acc1',
        kind: 'CSV',
        password: 'segredo-sintetico',
        mapping: '{"delimiter":";"}',
        dryRun: 'true',
      }),
    )
    expect(new TextDecoder().decode(input.bytes)).toBe('Data;Descrição;Valor\n')
    expect(input).toMatchObject({
      accountId: 'acc1',
      kind: 'CSV',
      password: 'segredo-sintetico',
      mapping: { delimiter: ';' },
      dryRun: true,
    })
    expect(Object.keys(input)).not.toContain('name')
  })

  it('sem dryRun grava; campos vazios viram ausentes', async () => {
    const input = await readImportRequest(
      request({ file: new Blob(['x']), accountId: 'acc1', kind: '', password: '' }),
    )
    expect(input).toMatchObject({ dryRun: false, kind: undefined, password: undefined })
    expect(input.mapping).toBeUndefined()
  })

  it('lê os duplicados forçados e recusa lista malformada', async () => {
    const base = { file: new Blob(['x']), accountId: 'acc1' }
    const input = await readImportRequest(
      request({ ...base, forceDuplicates: '["sintetico-item"]' }),
    )
    expect(input.forceDuplicates).toEqual(['sintetico-item'])
    expect(await codeOf(readImportRequest(request({ ...base, forceDuplicates: '{' })))).toBe(
      'ZodError',
    )
  })

  it('4 MB passa; 4 MB + 1 byte é recusado', async () => {
    const exact = await readImportRequest(
      request({ file: new Blob([new Uint8Array(MAX_IMPORT_FILE_BYTES)]), accountId: 'acc1' }),
    )
    expect(exact.bytes.byteLength).toBe(MAX_IMPORT_FILE_BYTES)
    expect(
      await codeOf(
        readImportRequest(
          request({
            file: new Blob([new Uint8Array(MAX_IMPORT_FILE_BYTES + 1)]),
            accountId: 'acc1',
          }),
        ),
      ),
    ).toBe('FILE_TOO_LARGE')
  })

  it('recusa pelo content-length antes de ler o corpo', async () => {
    expect(
      await codeOf(
        readImportRequest(
          new Request('http://localhost/api/imports', {
            method: 'POST',
            body: 'x',
            headers: { 'content-length': String(MAX_IMPORT_FILE_BYTES * 2) },
          }),
        ),
      ),
    ).toBe('FILE_TOO_LARGE')
  })

  it('sem arquivo, corpo que não é multipart, mapeamento quebrado, conta ou tipo inválidos', async () => {
    expect(await codeOf(readImportRequest(request({ accountId: 'acc1' })))).toBe('FILE_EMPTY')
    expect(
      await codeOf(
        readImportRequest(
          new Request('http://localhost/api/imports', {
            method: 'POST',
            body: '{}',
            headers: { 'content-type': 'application/json' },
          }),
        ),
      ),
    ).toBe('FILE_EMPTY')
    expect(
      await codeOf(
        readImportRequest(request({ file: new Blob(['x']), accountId: 'acc1', mapping: '{' })),
      ),
    ).toBe('MAPPING_INVALID')
    expect(await codeOf(readImportRequest(request({ file: new Blob(['x']) })))).toBe('ZodError')
    expect(
      await codeOf(
        readImportRequest(request({ file: new Blob(['x']), accountId: 'acc1', kind: 'XLSX' })),
      ),
    ).toBe('ZodError')
  })
})

describe('mapImportErrorToHttp', () => {
  it('mapeia cada família de erro para status e código', () => {
    expect(mapImportErrorToHttp(new FileImportError('FILE_TOO_LARGE', 'grande'))).toMatchObject({
      status: 413,
      body: { code: 'FILE_TOO_LARGE', error: 'grande' },
    })
    expect(mapImportErrorToHttp(new FileImportError('ACCOUNT_NOT_FOUND', 'x')).status).toBe(404)
    expect(
      mapImportErrorToHttp(new FileImportError('MAPPING_REQUIRED', 'x', { headers: ['Data'] })),
    ).toMatchObject({ status: 422, body: { details: { headers: ['Data'] } } })
    expect(mapImportErrorToHttp(new FileImportError('PDF_PASSWORD_REQUIRED', 'x')).status).toBe(422)
    expect(mapImportErrorToHttp(new ImportError('IMPORT_TOO_LARGE', 'x'))).toMatchObject({
      status: 413,
      body: { code: 'IMPORT_TOO_LARGE' },
    })
    expect(mapImportErrorToHttp(new ImportError('IMPORT_EMPTY', 'x')).status).toBe(422)
    expect(mapImportErrorToHttp(new z.ZodError([])).status).toBe(400)
    const auth = new Error('sem sessão')
    auth.name = 'AuthError'
    expect(mapImportErrorToHttp(auth)).toMatchObject({
      status: 401,
      body: { code: 'UNAUTHORIZED' },
    })
    const unknown = mapImportErrorToHttp(new Error('detalhe interno'))
    expect(unknown).toMatchObject({ status: 500, body: { code: 'INTERNAL_ERROR' } })
    expect(JSON.stringify(unknown.body)).not.toContain('detalhe interno')
  })
})

describe('possíveis duplicados pela tela (FC2-EX-20)', () => {
  it('sem marcação não manda nada; marcado vai em forceDuplicates, que confirma', async () => {
    const base = { file: new Blob(['x']), accountId: 'acc1' }
    expect((await readImportRequest(request(base))).forceDuplicates).toBeUndefined()
    const marked = await readImportRequest(request({ ...base, forceDuplicates: '["sintetico-1"]' }))
    expect(marked.forceDuplicates).toEqual(['sintetico-1'])
  })
})
