'use client'
import { CheckCircle2, CircleX, Circle, Clock3, ClipboardCheck, ListChecks, Target, Layers } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { performanceSummary } from '@/lib/dashboard/presentation.mjs'

const fmt = value => value.toLocaleString('en-IN')
function duration(seconds) {
  const mins = Math.floor(seconds / 60)
  return mins >= 60 ? Math.floor(mins / 60) + 'h ' + mins % 60 + 'm' : mins + 'm'
}

export default function PerformanceOverview({ attempts, coverage, detailed = false, attemptsError, insightsError, onRetry }) {
  const m = performanceSummary(attempts, coverage)
  const cards = [
    ['Tests completed', fmt(m.completed), ClipboardCheck],
    ['Questions attempted', fmt(m.attempted), ListChecks],
    ['Overall accuracy', m.accuracy == null ? '—' : m.accuracy + '%', Target],
    ['Units covered', coverage ? coverage.covered + ' / ' + coverage.total : '—', Layers],
    ...(detailed ? [
      ['Correct', fmt(m.correct), CheckCircle2], ['Incorrect', fmt(m.incorrect), CircleX],
      ['Unattempted', fmt(m.unattempted), Circle], ['Time studied', duration(m.seconds), Clock3],
    ] : []),
  ]
  return <section aria-labelledby="performance-overview-heading" className="mb-8">
    <div className="flex justify-between items-center gap-2 mb-3">
      <h2 id="performance-overview-heading" className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">Performance overview</h2>
      {!detailed && <a href="/analytics" className="text-xs font-medium text-primary hover:underline">View analytics</a>}
    </div>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {cards.map(([label, value, Icon]) => <Card key={label} aria-label={label}>
        <CardContent className="p-4">
          <div className="flex items-center gap-2 text-xs sm:text-sm text-muted-foreground"><Icon className="h-4 w-4 shrink-0" aria-hidden="true"/>{label}</div>
          <div className="mt-2 text-xl sm:text-2xl font-bold tabular-nums">{attemptsError && label !== 'Units covered' ? '—' : value}</div>
        </CardContent>
      </Card>)}
    </div>
    <p className="mt-2 text-xs text-muted-foreground">Across completed attempts. Accuracy is correct answers divided by attempted questions; units covered counts units with at least one attempted question.</p>
    {insightsError && <p className="mt-1 text-sm text-muted-foreground">Unit coverage temporarily unavailable. <button className="underline" onClick={onRetry}>Retry performance details</button></p>}
  </section>
}
