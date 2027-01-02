import { Card, CardContent } from '@/components/ui/card'

// The same read-only question content is used in the live test and admin preview.
export function TestPassage({passage}) {
  const q={passage}
  return <>{q.passage && <Card><CardContent className="pt-4 bg-slate-50 dark:bg-slate-900/40">
              <div className="text-xs uppercase text-muted-foreground mb-1">{q.passage.passage_label || 'Passage'}</div>
              <div className="text-sm whitespace-pre-line break-words leading-relaxed">{q.passage.passage_text}</div>
            </CardContent></Card>}</>
}
export function TestQuestionContent({question:q}) {
  return <><div className="text-base sm:text-[17px] leading-relaxed whitespace-pre-wrap break-words">{q.question_text}</div>
              {q.statements.length > 0 && <ul className="space-y-2 rounded-md bg-muted/40 border-l-2 border-primary/30 p-3 text-sm sm:text-base leading-relaxed">
                {q.statements.map(s=><li key={s.id} className="whitespace-pre-wrap break-words"><span className="font-semibold mr-2">{s.label}.</span>{s.text}</li>)}
              </ul>}
              {q.match_items.length > 0 && <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-md bg-muted/40 p-3 text-sm sm:text-base leading-relaxed">
                {['left','right'].map((side,i)=><div key={side} className="min-w-0 space-y-2"><div className="text-xs font-semibold text-muted-foreground uppercase">List-{i===0?'I':'II'}</div>{q.match_items.filter(m=>m.side===side).map(m=><div key={m.id} className="whitespace-pre-wrap break-words"><span className="font-semibold">{m.label}.</span> {m.text}</div>)}</div>)}
              </div>}</>
}
