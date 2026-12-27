import Link from 'next/link'
import { CircleAlert, CircleCheck } from 'lucide-react'

import { Banner, Button, GlassCard } from '@/components/fc'

import type { ImportResult } from './api-types'
import { plural } from './import-messages'

export function importedSummary(count: number): string {
  return plural(count, 'lançamento importado', 'lançamentos importados')
}

export function ImportDone({ result, onReset }: { result: ImportResult; onReset: () => void }) {
  const { uncategorized, error } = result.counts
  // O servidor responde 200 mesmo quando o ledger recusa lançamentos: isso não é sucesso.
  const nothingImported = result.counts.new === 0
  const leftOut = new Set(
    [
      ...(result.unpairedTransfers ?? []).filter((item) => !item.written),
      ...(result.possibleTransfers ?? []).filter((item) => !item.written),
      ...(result.pendingCardPayments ?? []),
    ].map((item) => item.externalId),
  ).size

  return (
    <GlassCard padding="lg" className="flex flex-col items-center gap-3 text-center">
      {nothingImported ? (
        <CircleAlert aria-hidden="true" className="text-fc-pend size-10" />
      ) : (
        <CircleCheck aria-hidden="true" className="text-fc-in size-10" />
      )}
      <p className="fc-text-h2 text-fc-text">
        {nothingImported ? 'Nenhum lançamento foi importado' : importedSummary(result.counts.new)}
      </p>
      {error > 0 ? (
        <Banner
          tone="pend"
          title={`${plural(error, 'linha não pôde', 'linhas não puderam')} ser lida${error === 1 ? '' : 's'} ou gravada${error === 1 ? '' : 's'}.`}
        >
          Confira em Lançamentos o que entrou antes de enviar o arquivo de novo.
        </Banner>
      ) : null}
      {result.skippedByReconciledPeriod ? (
        <Banner
          tone="pend"
          title={`${plural(result.skippedByReconciledPeriod, 'lançamento ficou', 'lançamentos ficaram')} de fora por cair em período já conferido.`}
        />
      ) : null}
      {leftOut > 0 ? (
        <Banner
          tone="pend"
          title={`${plural(leftOut, 'linha ficou', 'linhas ficaram')} de fora (transferência sem par ou fatura pendente): o saldo difere do banco até resolver.`}
        />
      ) : null}
      {uncategorized > 0 ? (
        <p className="fc-text-sub text-fc-text-2">
          {plural(uncategorized, 'ficou sem categoria', 'ficaram sem categoria')}.
        </p>
      ) : null}
      <div className="mt-2 flex w-full flex-col gap-2">
        <Button asChild size="lg">
          <Link href="/lancamentos">Ver lançamentos</Link>
        </Button>
        <Button variant="glass" onClick={onReset}>
          Importar outro arquivo
        </Button>
      </div>
    </GlassCard>
  )
}
