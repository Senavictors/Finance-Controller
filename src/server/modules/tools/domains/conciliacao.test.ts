import { describe, expect, it, vi } from 'vitest'

import { MatchingError } from '@/server/modules/matching'

import { ToolError } from '../kit'
import { CONCILIACAO_TOOLS, type ConciliacaoDeps } from './conciliacao'

const run = (name: string, deps: Partial<ConciliacaoDeps>, args: unknown) =>
  CONCILIACAO_TOOLS.find((t) => t.name === name)!.run(
    deps as ConciliacaoDeps,
    { userId: 'sintetico-user' },
    args,
  )

describe('tools de conciliação', () => {
  it('publica leitura e escrita', () => {
    expect(CONCILIACAO_TOOLS.map((t) => [t.name, t.write])).toEqual([
      ['sugerir_transferencias_e_pagamentos', false],
      ['aplicar_sugestao_de_transferencia', true],
      ['aplicar_sugestao_de_pagamento_de_fatura', true],
      ['casar_lancamento_com_previsto', true],
    ])
  })

  it('ações que apagam lançamento são destrutivas', () => {
    expect(CONCILIACAO_TOOLS.filter((t) => t.destructive).map((t) => t.name)).toEqual([
      'aplicar_sugestao_de_transferencia',
      'aplicar_sugestao_de_pagamento_de_fatura',
      'casar_lancamento_com_previsto',
    ])
  })

  it('casar_lancamento_com_previsto repassa os ids e devolve reais', async () => {
    const applyMatch = vi.fn(async () => ({
      transaction: {
        id: 'p',
        date: new Date('2027-01-05T12:00:00.000Z'),
        amount: -1250,
        status: 'CLEARED',
      },
      removedId: 'l',
    }))
    const output = await run(
      'casar_lancamento_com_previsto',
      { applyMatch: applyMatch as never },
      { idLancamento: 'l', idPrevisto: 'p' },
    )
    expect(applyMatch).toHaveBeenCalledWith('sintetico-user', { incomingId: 'l', plannedId: 'p' })
    expect(output).toEqual({ id: 'p', data: '2027-01-05', valor: -12.5, situacao: 'CLEARED' })
  })

  it('erro de domínio vira ToolError', async () => {
    const applyTransfer = vi.fn(async () => {
      throw new MatchingError('recusado')
    })
    await expect(
      run('aplicar_sugestao_de_transferencia', { applyTransfer }, { idSaida: 'a', idEntrada: 'b' }),
    ).rejects.toThrow(ToolError)
  })
})
