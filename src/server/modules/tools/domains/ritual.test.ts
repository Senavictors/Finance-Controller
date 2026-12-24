import { describe, expect, it } from 'vitest'

import { RITUAL_TOOLS } from './ritual'

describe('consultar_ritual', () => {
  it('é leitura e traduz a visão do ritual', async () => {
    const tool = RITUAL_TOOLS[0]!
    expect(tool.write).toBe(false)
    const result = await tool.run(
      {
        getRitual: async () => ({
          streak: 3,
          graceUsed: 1,
          todayState: 'PENDING',
          weekDone: 4,
          pendingReview: 2,
        }),
      },
      { userId: 'sintetico-user' },
      {},
    )
    expect(result).toEqual({
      sequenciaDias: 3,
      folgasUsadas: 1,
      hojeConcluido: false,
      diasCompletosNaSemana: 4,
      itensParaRevisar: 2,
    })
  })
})
