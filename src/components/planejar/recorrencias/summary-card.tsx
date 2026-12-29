import { AmountText, GlassCard, ListRow } from '@/components/fc'
import { Stat } from '@/components/insights'
import { shortDay } from '@/lib/period'
import type { RecurrenceOverviewResult } from '@/server/modules/recurring'

import { Disclosure } from './disclosure'

export function SummaryCard({ overview }: { overview: RecurrenceOverviewResult }) {
  const { ciclo, totalDeGastos, repasses, atrasadosAnteriores } = overview
  return (
    <GlassCard
      as="section"
      variant="strong"
      padding="lg"
      aria-labelledby="resumo-do-ciclo"
      className="flex min-w-0 flex-col gap-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id="resumo-do-ciclo" className="fc-text-caption text-fc-text-2 uppercase">
          Ciclo de {shortDay(ciclo.inicio)} a {shortDay(ciclo.fim)} · falta pagar
        </h2>
        <AmountText cents={overview.oQueFaltaPagarCents} tone="neutral" size="hero" />
      </div>

      <div className="flex flex-wrap gap-4">
        <Stat label="Gastos recorrentes" cents={totalDeGastos.totalCents} />
        <Stat label="Já pago" cents={totalDeGastos.pagoCents} tone="in" />
      </div>

      <div className="border-fc-divider grid grid-cols-1 gap-3 border-t pt-4 sm:grid-cols-3">
        <Stat label="Fixas" cents={overview.fixas.totalCents} />
        <Stat label="Parcelas de cartão" cents={overview.parcelasDeCartao.totalCents} />
        <Stat label="Empréstimos" cents={overview.emprestimos.totalCents} />
      </div>

      <div data-slot="repasses-line" className="border-fc-divider border-t pt-4">
        <div className="flex items-baseline justify-between gap-3">
          <span className="fc-text-label text-fc-text">Repasses</span>
          <AmountText cents={repasses.totalCents} tone="neutral" />
        </div>
        <p className="fc-text-sub text-fc-text-2">
          Ficam fora do total de gastos: a compra já foi contada.
        </p>
      </div>

      {atrasadosAnteriores.itens.length > 0 ? (
        <div className="border-fc-pend/40 flex flex-col gap-1 border-t pt-4">
          <div className="flex items-baseline justify-between gap-3">
            <span className="fc-text-label text-fc-pend">Atrasados de ciclos anteriores</span>
            <AmountText cents={atrasadosAnteriores.totalCents} tone="pend" />
          </div>
          <Disclosure title={`Ver atrasados (${atrasadosAnteriores.itens.length})`} level={3}>
            <ul>
              {atrasadosAnteriores.itens.map((item) => (
                <li key={item.id}>
                  <ListRow
                    wrap
                    title={item.nome}
                    subtitle={[shortDay(item.data), item.conta].filter(Boolean).join(' · ')}
                    trailing={<AmountText cents={item.valorCents} tone="pend" />}
                  />
                </li>
              ))}
            </ul>
          </Disclosure>
        </div>
      ) : null}
    </GlassCard>
  )
}
