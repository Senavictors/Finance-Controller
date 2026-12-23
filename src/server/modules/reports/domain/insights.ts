import type { FinancialReport, Insight } from './types'

type Base = Omit<FinancialReport, 'insights'>

const brl = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pct = (fraction: number) => `${Math.round(fraction * 100)}%`

const MONTH_NAMES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
]
export const monthName = (month: string) => MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month

export function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2
    ? sorted[middle]!
    : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2)
}

const TONE_ORDER = { critical: 0, warning: 1, info: 2, positive: 3 } as const

/**
 * Diagnóstico por regras: onde o dinheiro está escapando e o que fazer. Sem IA: cada achado sai
 * de uma conta explícita sobre o relatório, para ser auditável e estável.
 */
export function buildInsights(report: Base): Insight[] {
  const insights: Insight[] = []
  const { totals, byMonth, byCategory } = report
  const active = byMonth.filter((point) => point.count > 0)
  if (totals.count === 0) return insights

  // 1. Resultado do período.
  if (totals.income > 0 && totals.net < 0) {
    insights.push({
      id: 'deficit',
      tone: 'critical',
      title: `Você gastou ${brl(-totals.net)} a mais do que ganhou`,
      detail: `Entraram ${brl(totals.income)} e saíram ${brl(totals.expense)} no período. A diferença foi coberta por empréstimo, cartão ou dinheiro de terceiros.`,
      action: `Para empatar, o gasto médio precisa cair ${brl(Math.ceil(-totals.net / active.length))} por mês.`,
      amount: -totals.net,
    })
  } else if (totals.savingsRate !== null && totals.savingsRate >= 0.1) {
    insights.push({
      id: 'surplus',
      tone: 'positive',
      title: `Sobrou ${pct(totals.savingsRate)} da renda`,
      detail: `Entraram ${brl(totals.income)} e saíram ${brl(totals.expense)}: ${brl(totals.net)} livres no período.`,
      action: 'Dê destino a essa sobra (reserva ou quitação de dívida) antes que ela vire gasto.',
      amount: totals.net,
    })
  } else if (totals.savingsRate !== null) {
    insights.push({
      id: 'tight',
      tone: 'warning',
      title: `Margem apertada: sobrou só ${pct(Math.max(0, totals.savingsRate))} da renda`,
      detail: `Entraram ${brl(totals.income)} e saíram ${brl(totals.expense)}. Qualquer imprevisto vira dívida.`,
      action: 'Mire em pelo menos 10% de sobra por mês.',
      amount: totals.net,
    })
  }

  // 2. Meses no vermelho.
  const red = active.filter((point) => point.net < 0)
  if (active.length >= 2 && red.length > 0) {
    const worst = [...red].sort((a, b) => a.net - b.net)[0]!
    insights.push({
      id: 'red-months',
      tone: red.length >= active.length / 2 ? 'critical' : 'warning',
      title: `${red.length} de ${active.length} meses fecharam no vermelho`,
      detail: `O pior foi ${monthName(worst.month)}, com ${brl(-worst.net)} de gasto acima da renda do mês.`,
      action:
        'Olhe o que entrou de diferente nos meses ruins: costuma ser compra grande ou dívida.',
      amount: red.reduce((sum, point) => sum - point.net, 0),
    })
  }

  // 3. Meses de pico.
  const typical = totals.typicalMonthlyExpense
  const spikes = active.filter((point) => typical > 0 && point.expense > typical * 1.5)
  if (active.length >= 4 && spikes.length > 0) {
    const names = spikes.map((point) => monthName(point.month)).join(', ')
    const extra = spikes.reduce((sum, point) => sum + (point.expense - typical), 0)
    insights.push({
      id: 'spikes',
      tone: 'warning',
      title: `Gasto disparou em ${names}`,
      detail: `Seu mês típico custa ${brl(typical)}. Nesses meses o gasto passou de 150% disso, somando ${brl(extra)} acima do normal.`,
      action: 'Planeje esses picos com antecedência em vez de absorver no mês.',
      amount: extra,
    })
  }

  // 4. Tendência recente.
  if (active.length >= 6) {
    const recent = active.slice(-3)
    const before = active.slice(0, -3)
    const recentAvg = recent.reduce((sum, point) => sum + point.expense, 0) / recent.length
    const beforeAvg = before.reduce((sum, point) => sum + point.expense, 0) / before.length
    if (beforeAvg > 0 && recentAvg > beforeAvg * 1.25) {
      insights.push({
        id: 'trend-up',
        tone: 'warning',
        title: `Seus gastos estão subindo: +${pct(recentAvg / beforeAvg - 1)} nos últimos 3 meses`,
        detail: `Média recente de ${brl(Math.round(recentAvg))} por mês, contra ${brl(Math.round(beforeAvg))} antes.`,
        action: 'Confira se a renda subiu junto; se não, o padrão novo não se sustenta.',
        amount: Math.round(recentAvg - beforeAvg),
      })
    } else if (beforeAvg > 0 && recentAvg < beforeAvg * 0.8) {
      insights.push({
        id: 'trend-down',
        tone: 'positive',
        title: `Gastos em queda: ${pct(1 - recentAvg / beforeAvg)} menores nos últimos 3 meses`,
        detail: `Média recente de ${brl(Math.round(recentAvg))} por mês, contra ${brl(Math.round(beforeAvg))} antes.`,
        action: null,
        amount: Math.round(beforeAvg - recentAvg),
      })
    }
  }

  // 5. Concentração por categoria.
  const top = byCategory[0]
  if (top && top.share >= 0.2) {
    insights.push({
      id: 'top-category',
      tone: 'info',
      title: `${top.name} é seu maior gasto: ${pct(top.share)} de tudo`,
      detail: `${brl(top.total)} em ${top.count} lançamentos, média de ${brl(Math.round(top.total / active.length))} por mês.`,
      action: `Cortar 20% aqui libera ${brl(Math.round((top.total * 0.2) / active.length))} por mês.`,
      amount: top.total,
    })
  }

  // 6. Desejos acima do saudável.
  const wants = report.byNature.find((item) => item.key === 'WANT')
  if (wants && totals.income > 0 && wants.total / totals.income > 0.3) {
    insights.push({
      id: 'wants',
      tone: 'warning',
      title: `${pct(wants.total / totals.income)} da renda foi para gastos não essenciais`,
      detail: `${brl(wants.total)} em categorias de desejo (lazer, compras, comida fora). A referência saudável é até 30%.`,
      action: `Trazer para 30% libera ${brl(Math.round((wants.total - totals.income * 0.3) / active.length))} por mês.`,
      amount: wants.total,
    })
  }

  // 7. Peso das dívidas.
  const debts = byCategory.find((slice) => slice.key === 'dividas-financeiro')
  if (debts && totals.income > 0 && debts.total / totals.income >= 0.08) {
    insights.push({
      id: 'debts',
      tone: debts.total / totals.income >= 0.2 ? 'critical' : 'warning',
      title: `Dívidas e juros consomem ${pct(debts.total / totals.income)} da sua renda`,
      detail: `${brl(debts.total)} em parcelas, juros e tarifas no período (${brl(Math.round(debts.total / active.length))} por mês).`,
      action: 'Priorize quitar a dívida de juro mais alto; cada parcela encerrada vira folga fixa.',
      amount: debts.total,
    })
  }

  // 8. Gastos formiga.
  const smallTotal = report.frequentSmall.reduce((sum, item) => sum + item.total, 0)
  if (report.frequentSmall.length > 0 && smallTotal > 0) {
    const leader = report.frequentSmall[0]!
    insights.push({
      id: 'small-frequent',
      tone: 'info',
      title: `Gastos pequenos e repetidos somaram ${brl(smallTotal)}`,
      detail: `${report.frequentSmall.length} hábitos de até R$ 50 por vez. O maior é ${leader.name}: ${leader.count} vezes, ${brl(leader.total)} no total.`,
      action: 'São os mais fáceis de reduzir sem mudar de vida: escolha um e corte pela metade.',
      amount: smallTotal,
    })
  }

  // 9. Dependência do crédito.
  const credit = report.byMethod.find((item) => item.key === 'credito')
  if (credit && credit.share >= 0.35) {
    insights.push({
      id: 'credit',
      tone: 'info',
      title: `${pct(credit.share)} dos gastos passaram pelo cartão de crédito`,
      detail: `${brl(credit.total)} no crédito. Cartão adia a dor do gasto e esconde o tamanho do mês.`,
      action: 'Acompanhe a fatura aberta toda semana, não só no vencimento.',
      amount: credit.total,
    })
  }

  // 10. Concentração da renda.
  const mainSource = report.incomeBySource[0]
  if (mainSource && report.incomeBySource.length > 1 && mainSource.share >= 0.7) {
    insights.push({
      id: 'income-concentration',
      tone: 'info',
      title: `${pct(mainSource.share)} da renda vem de uma fonte só`,
      detail: `${mainSource.name} respondeu por ${brl(mainSource.total)} de ${brl(totals.income)}.`,
      action: 'Renda concentrada pede reserva maior: mire em 6 meses de gasto guardados.',
      amount: mainSource.total,
    })
  }

  return insights.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone])
}
